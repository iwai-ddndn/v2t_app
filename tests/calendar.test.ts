import { afterEach, describe, expect, test, vi } from 'vitest';
import { newSession, useSessions } from '@/store/sessions';
import { useSettings } from '@/store/settings';
import { finalizeSession } from '@/store/finalize';
// 折り返し行(先頭が空白)は、テストの中では先頭の | で表す
// @ts-expect-error 中継は素の JS
import { expand, instancesBetween, matchRecording, ownerFromUrl, parseEvents } from '../worker/src/calendar.js';
// @ts-expect-error 中継は素の JS
import { buildPage } from '../worker/src/index.js';

const T = (s: string) => Date.parse(s);
const ics = (...events: string[]) => ['BEGIN:VCALENDAR', ...events.map((e) => `BEGIN:VEVENT\r\n${e.trim().split('\n').map((l) => l.trim().replace(/^\|/, ' ')).join('\r\n')}\r\nEND:VEVENT`), 'END:VCALENDAR'].join('\r\n');

describe('iCal の読み取り', () => {
  test('タイムゾーン付き・UTC・折り返し・エスケープ・出席者', () => {
    const evs = parseEvents(ics(`
      UID:a
      DTSTART;TZID=Asia/Tokyo:20261208T224500
      DTEND;TZID=Asia/Tokyo:20261208T233000
      SUMMARY:ウェルネス\\, データ相談
      DESCRIPTION:議題\\n1. 方向性
      ATTENDEE;CN=田中 太郎;PARTSTAT=ACCEPTED:mailto:tanaka@example.com
      ATTENDEE;CN=会議室A;CUTYPE=RESOURCE:mailto:room@example.com
      ATTENDEE;PARTSTAT=DECLINED:mailto:no@example.com
      ATTENDEE;CN=me@gmail.com:mailto:me@gmail.com
    `, `
      UID:b
      DTSTART:20261208T010000Z
      DURATION:PT1H
      SUMMARY:長い名前の
      |予定
    `));
    expect(evs).toHaveLength(2);
    expect(evs[0].start.utc).toBe(T('2026-12-08T13:45:00Z'));
    expect(evs[0].length).toBe(45 * 60000);
    expect(evs[0].title).toBe('ウェルネス, データ相談');
    expect(evs[0].description).toBe('議題\n1. 方向性');
    expect(evs[0].attendees.map((a: { email: string }) => a.email)).toEqual(['tanaka@example.com', 'me@gmail.com']);
    expect(evs[1]).toMatchObject({ title: '長い名前の予定', length: 3600000 });
    expect(evs[1].start.utc).toBe(T('2026-12-08T01:00:00Z'));
  });
  test('範囲を渡すと、遠い単発の予定は飛ばし、繰り返しと近い予定は残す', () => {
    const evs = parseEvents(ics(
      'UID:far\nDTSTART:20200101T010000Z\nDURATION:PT1H\nSUMMARY:昔',
      'UID:near\nDTSTART;TZID=Asia/Tokyo:20261208T090000\nDURATION:PT1H\nSUMMARY:近い',
      'UID:rec\nDTSTART:20200101T010000Z\nDURATION:PT1H\nRRULE:FREQ=DAILY\nSUMMARY:毎日',
    ), 'Asia/Tokyo', { from: T('2026-12-08T00:00:00Z'), to: T('2026-12-08T02:00:00Z') });
    expect(evs.map((e: { title: string }) => e.title)).toEqual(['近い', '毎日']);
    const inst = instancesBetween(evs, T('2026-12-08T00:00:00Z'), T('2026-12-08T02:00:00Z'));
    expect(inst.map((e: { title: string; startUtc: number }) => `${e.title}@${new Date(e.startUtc).toISOString()}`)).toEqual(['近い@2026-12-08T00:00:00.000Z', '毎日@2026-12-08T01:00:00.000Z']);
  });
  test('非公開アドレスから持ち主のメールを取り出す', () => {
    expect(ownerFromUrl('https://calendar.google.com/calendar/ical/me%40gmail.com/private-abc/basic.ics')).toBe('me@gmail.com');
    expect(ownerFromUrl('')).toBe('');
  });
});

describe('繰り返しの予定', () => {
  const weekly = `
    UID:w
    DTSTART;TZID=Asia/Tokyo:20261102T100000
    DTEND;TZID=Asia/Tokyo:20261102T110000
    RRULE:FREQ=WEEKLY;BYDAY=MO,WE
    EXDATE;TZID=Asia/Tokyo:20261207T100000
    SUMMARY:定例`;
  test('毎週(曜日指定)を展開し、除外日を抜く', () => {
    const [ev] = parseEvents(ics(weekly));
    const got = expand(ev, T('2026-12-06T00:00:00Z'), T('2026-12-10T00:00:00Z')).map((t: number) => new Date(t).toISOString());
    expect(got).toEqual(['2026-12-09T01:00:00.000Z']);
  });
  test('変更された回は差し替わり、取り消された回は消える', () => {
    const evs = parseEvents(ics(weekly, `
      UID:w
      RECURRENCE-ID;TZID=Asia/Tokyo:20261209T100000
      DTSTART;TZID=Asia/Tokyo:20261209T140000
      DTEND;TZID=Asia/Tokyo:20261209T150000
      SUMMARY:定例(時間変更)`, `
      UID:w
      RECURRENCE-ID;TZID=Asia/Tokyo:20261202T100000
      DTSTART;TZID=Asia/Tokyo:20261202T100000
      STATUS:CANCELLED
      SUMMARY:定例`));
    const inst = instancesBetween(evs, T('2026-11-30T00:00:00Z'), T('2026-12-10T00:00:00Z'));
    expect(inst.map((e: { title: string; startUtc: number }) => `${e.title}@${new Date(e.startUtc).toISOString()}`).sort()).toEqual([
      '定例(時間変更)@2026-12-09T05:00:00.000Z',
      '定例@2026-11-30T01:00:00.000Z',
    ]);
  });
  test('毎月第2火曜・回数・終わりの日', () => {
    const [m] = parseEvents(ics(`UID:m\nDTSTART;TZID=Asia/Tokyo:20260714T090000\nDTEND;TZID=Asia/Tokyo:20260714T093000\nRRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=6\nSUMMARY:月次`));
    const got = expand(m, T('2026-01-01T00:00:00Z'), T('2027-12-31T00:00:00Z')).map((t: number) => new Date(t).toISOString().slice(0, 10));
    expect(got).toEqual(['2026-07-14', '2026-08-11', '2026-09-08', '2026-10-13', '2026-11-10', '2026-12-08']);
    const [d] = parseEvents(ics(`UID:d\nDTSTART:20261201T000000Z\nDURATION:PT15M\nRRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261207T000000Z\nSUMMARY:朝会`));
    expect(expand(d, 0, T('2027-01-01T00:00:00Z'))).toHaveLength(4);
  });
  test('終日の予定は候補にしない', () => {
    const evs = parseEvents(ics(`UID:x\nDTSTART;VALUE=DATE:20261208\nDTEND;VALUE=DATE:20261209\nSUMMARY:休み`));
    expect(instancesBetween(evs, T('2026-12-07T00:00:00Z'), T('2026-12-09T00:00:00Z'))).toEqual([]);
  });
});

describe('録音との照合', () => {
  const ev = (title: string, s: string, e: string, attendees: { name: string; email: string }[] = []) => ({ title, startUtc: T(s), endUtc: T(e), attendees, description: '' });
  test('重なる予定が1件なら一致。自分と重複は出席者から外す', () => {
    const r = matchRecording([
      ev('A社定例', '2026-12-08T01:00:00Z', '2026-12-08T02:00:00Z', [{ name: '田中', email: 't@x' }, { name: '', email: 'me@gmail.com' }, { name: '田中', email: 't@x' }, { name: '', email: 'sato@x' }]),
      ev('別の予定', '2026-12-08T05:00:00Z', '2026-12-08T06:00:00Z'),
    ], T('2026-12-08T01:03:00Z'), T('2026-12-08T01:50:00Z'), 'me@gmail.com');
    expect(r.status).toBe('一致');
    expect(r.events[0]).toMatchObject({ title: 'A社定例', attendees: ['田中', 'sato'] });
  });
  test('稼働時間のような長い枠は無視する', () => {
    const r = matchRecording([ev('[稼働]docomo', '2026-12-08T00:00:00Z', '2026-12-08T09:00:00Z')], T('2026-12-08T03:00:00Z'), T('2026-12-08T03:30:00Z'));
    expect(r).toEqual({ status: '該当なし', events: [] });
  });
  test('同じくらい当てはまる予定が複数なら候補複数、はっきり差があれば一致', () => {
    const rec = [T('2026-12-08T01:00:00Z'), T('2026-12-08T02:00:00Z')] as const;
    const both = matchRecording([ev('X', '2026-12-08T01:00:00Z', '2026-12-08T02:00:00Z'), ev('Y', '2026-12-08T01:00:00Z', '2026-12-08T02:00:00Z')], ...rec);
    expect(both.status).toBe('候補複数');
    expect(both.events).toHaveLength(2);
    const clear = matchRecording([ev('X', '2026-12-08T01:00:00Z', '2026-12-08T02:00:00Z'), ev('Y', '2026-12-08T01:50:00Z', '2026-12-08T03:00:00Z')], ...rec);
    expect(clear).toMatchObject({ status: '一致', events: [{ title: 'X' }] });
  });
  test('少し早く録音を始めても、開始が30分以内なら拾う', () => {
    const r = matchRecording([ev('面談', '2026-12-08T01:20:00Z', '2026-12-08T01:50:00Z')], T('2026-12-08T00:55:00Z'), T('2026-12-08T01:05:00Z'));
    expect(r.status).toBe('一致');
  });
});

describe('Notion ページへの反映', () => {
  const base = { title: '面談', aiTitle: 'AIの題', startedAt: '2026-12-08T01:00:00.000Z', durationSec: 600, participants: ['佐藤', '田中'], summary: [], decisions: [], todos: [], flags: [], transcript: 'x' };
  test('一致なら照合・予定・出席者・予定の欄が入る', () => {
    const page = buildPage({ NOTION_DATA_SOURCE_ID: 'd' }, { ...base, calendar: { status: '一致', events: [{ title: '面談', start: '2026-12-08T01:00:00.000Z', end: '2026-12-08T01:30:00.000Z', location: 'Zoom', attendees: ['田中'], description: '議題です' }] } });
    expect(page.properties.カレンダー照合.select.name).toBe('一致');
    expect(page.properties.カレンダー予定.rich_text[0].text.content).toBe('面談(12/8 10:00〜10:30)');
    expect(page.properties.参加者.rich_text[0].text.content).toBe('田中、佐藤');
    const texts = page.children.map((b: Record<string, { rich_text: { text: { content: string } }[] }>) => b[b.type as unknown as string]?.rich_text?.[0]?.text.content);
    expect(texts.slice(0, 6)).toEqual(['カレンダーの予定', '面談(12/8 10:00〜10:30)', '場所: Zoom', '出席者: 田中', 'AI が付けた見出し: AIの題', '議題です']);
  });
  test('候補複数・該当なし・壊れた結果', () => {
    const multi = buildPage({}, { ...base, calendar: { status: '候補複数', events: [{ title: 'X', start: '2026-12-08T01:00:00Z', end: '2026-12-08T02:00:00Z' }, { title: 'Y', start: '2026-12-08T01:00:00Z', end: '2026-12-08T02:00:00Z' }] } });
    expect(multi.properties.カレンダー予定.rich_text[0].text.content).toBe('X(12/8 10:00〜11:00) / Y(12/8 10:00〜11:00)');
    expect(multi.children[0].heading_2.rich_text[0].text.content).toBe('要点');
    expect(buildPage({}, { ...base, calendar: { status: '該当なし', events: [] } }).properties.カレンダー照合.select.name).toBe('該当なし');
    expect(buildPage({}, { ...base, calendar: { status: '一致', events: [] } }).properties.カレンダー照合.select.name).toBe('未照合');
    expect(buildPage({}, { ...base, calendar: 'x' }).properties.カレンダー予定).toBeUndefined();
  });
});

describe('送信時の照合(アプリ側)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const hit = { status: '一致', events: [{ title: 'A社定例', start: '2026-12-08T01:00:00Z', end: '2026-12-08T02:00:00Z', location: '', attendees: ['田中'], description: '' }] };
  const run = async (title: string, calendar: unknown, calStatus = 200) => {
    useSettings.getState().set({ openaiKey: '', aiMinutes: false, notionAuto: true, notionRelayUrl: 'https://relay.example', notionRelaySecret: 'secret' });
    useSessions.setState({ current: { ...newSession(), title }, history: [] });
    useSessions.getState().addSegment({ t: 1, text: '見積もりの件です。続き' });
    const ended = useSessions.getState().endCurrent({ keepEmptyTitle: true })!;
    const bodies: Record<string, unknown> = {};
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      bodies[path] = JSON.parse(String(init.body));
      if (path === '/calendar') return new Response(JSON.stringify(calendar), { status: calStatus });
      return new Response(JSON.stringify({ ok: true, url: 'https://notion.so/p' }));
    }));
    const r = await finalizeSession(ended.id);
    return { r, bodies, saved: useSessions.getState().history[0] };
  };
  test('一致した予定名を会議名にし、照合結果を一緒に送る', async () => {
    const { r, bodies, saved } = await run('', hit);
    expect(r.errors).toEqual([]);
    expect(saved.title).toBe('A社定例');
    expect(bodies['/minutes']).toMatchObject({ title: 'A社定例', calendar: { status: '一致' } });
    expect(bodies['/calendar']).toHaveProperty('start', saved.createdAt);
  });
  test('自分で付けた名前は予定名で上書きしない', async () => {
    const { saved, bodies } = await run('自分の題', hit);
    expect(saved.title).toBe('自分の題');
    expect(bodies['/minutes']).toMatchObject({ title: '自分の題', calendar: { status: '一致' } });
  });
  test('照合に失敗しても議事録は送る(未照合のまま)', async () => {
    const { r, bodies, saved } = await run('', { error: 'カレンダー 404' }, 502);
    expect(r.errors).toEqual([]);
    expect(saved.notion?.status).toBe('sent');
    expect(bodies['/minutes']).not.toHaveProperty('calendar');
  });
});
