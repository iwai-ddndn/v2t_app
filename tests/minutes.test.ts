import { afterEach, describe, expect, test, vi } from 'vitest';
import { buildRelayPayload, normalizeMinutes, relayReady, transcriptLines } from '@/lib/minutes';
import { newSession, useSessions } from '@/store/sessions';
import { loadSettings } from '@/store/settings';
import { useSettings } from '@/store/settings';
import { finalizeSession } from '@/store/finalize';
// @ts-expect-error 中継は素の JS
import { buildPage, chunks } from '../worker/src/index.js';

const env = { NOTION_DATA_SOURCE_ID: 'ds-1' };

describe('AI のまとめを整える', () => {
  test('足りない値・不正な値は既定値になる', () => {
    const m = normalizeMinutes({ title: ' 定例 ', kind: '謎', summary: ['a', '', null], todos: [{ text: 'x', due: '来週' }, 'y', { text: '' }] });
    expect(m).toEqual({ title: '定例', kind: 'その他', participants: [], summary: ['a'], decisions: [], todos: [{ text: 'x', due: null }, { text: 'y', due: null }] });
  });
  test('壊れた応答でも落ちない', () => {
    expect(normalizeMinutes(null).kind).toBe('その他');
  });
});

describe('Notion への送信内容', () => {
  test('既存の設定には新しい項目の既定値が入る', () => {
    const s = loadSettings(JSON.stringify({ settingsVersion: 3, openaiKey: 'k' }));
    expect(s).toMatchObject({ aiMinutes: true, notionAuto: true, notionRelayUrl: '' });
    expect(relayReady(s)).toBe(false);
    expect(relayReady({ notionRelayUrl: 'https://x', notionRelaySecret: 's' })).toBe(true);
  });
  test('中継に送る中身と、中継が作る Notion ページ', () => {
    const s = { ...newSession(), title: '', createdAt: '2026-12-08T01:00:00.000Z', durationSec: 1800, flags: [65],
      segments: [{ id: 'a', t: 5, text: 'はじめます' }, { id: 'b', t: 70, text: '見積もりは来週', speaker: 1 }],
      minutes: { title: 'A社定例', kind: '取引先' as const, participants: ['田中'], summary: ['見積もりの話'], decisions: ['来週出す'], todos: [{ text: '見積もり送付', due: '2026-12-15' }] } };
    const p = buildRelayPayload(s);
    expect(p).toMatchObject({ title: 'A社定例', kind: '取引先', flags: ['01:05'], durationSec: 1800 });
    expect(p.transcript).toBe(transcriptLines(s.segments));
    expect(p.transcript).toContain('[01:10] 話者1: 見積もりは来週');

    const page = buildPage(env, p);
    expect(page.parent).toEqual({ type: 'data_source_id', data_source_id: 'ds-1' });
    expect(page.properties.会議名.title[0].text.content).toBe('A社定例');
    expect(page.properties.日時.date).toEqual({ start: '2026-12-08T01:00:00.000Z', end: '2026-12-08T01:30:00.000Z' });
    expect(page.properties.カレンダー照合.select.name).toBe('未照合');
    expect(page.properties.文字起こし元.select.name).toBe('会議メモ');
    expect(page.properties.ToDo.rich_text[0].text.content).toBe('・見積もり送付(期限 2026-12-15)');
    expect(page.children.some((b: { type: string }) => b.type === 'to_do')).toBe(true);
  });
  test('長い文字起こしは 2000 字未満に分けて、欠けない', () => {
    const t = `${'あ'.repeat(5000)}\n${'い'.repeat(10)}\n`.repeat(20);
    const c: string[] = chunks(t);
    expect(Math.max(...c.map((x) => x.length))).toBeLessThanOrEqual(1900);
    expect(c.join('').replace(/\n/g, '')).toBe(t.replace(/\n/g, ''));
  });
});

describe('終了後の仕上げ', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  test('タイトルが空なら AI のタイトルを付け、Notion に送る', async () => {
    useSettings.getState().set({ openaiKey: 'k', aiMinutes: true, notionAuto: true, notionRelayUrl: 'https://relay.example/', notionRelaySecret: 'secret' });
    useSessions.setState({ current: newSession(), history: [] });
    useSessions.getState().addSegment({ t: 1, text: '来週のリリースについて確認します' });
    const ended = useSessions.getState().endCurrent({ keepEmptyTitle: true })!;
    expect(ended.title).toBe('');
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.includes('openai')) return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title: 'リリース確認', kind: '社内', summary: ['確認'] }) } }], usage: {} }));
      return new Response(JSON.stringify({ ok: true, url: 'https://notion.so/p' }));
    }));
    const r = await finalizeSession(ended.id);
    expect(r).toEqual({ titled: 'リリース確認', notionUrl: 'https://notion.so/p', errors: [] });
    const saved = useSessions.getState().history[0];
    expect(saved.title).toBe('リリース確認');
    expect(saved.notion).toMatchObject({ status: 'sent', url: 'https://notion.so/p' });
    const sent = calls.find((c) => c.url.endsWith('/minutes'))!;
    expect(sent.url).toBe('https://relay.example/minutes');
    expect(new Headers(sent.init.headers).get('Authorization')).toBe('Bearer secret');
  });
  test('自分で付けたタイトルは変えない。失敗しても記録は残り、状況が分かる', async () => {
    useSettings.getState().set({ openaiKey: 'k', aiMinutes: true, notionAuto: true, notionRelayUrl: 'https://relay.example', notionRelaySecret: 'secret' });
    useSessions.setState({ current: { ...newSession(), title: '自分の題' }, history: [] });
    useSessions.getState().addSegment({ t: 1, text: '本文です' });
    const ended = useSessions.getState().endCurrent({ keepEmptyTitle: true })!;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('openai')
      ? new Response('down', { status: 500 })
      : new Response(JSON.stringify({ error: '合言葉が違います' }), { status: 401 }))));
    const r = await finalizeSession(ended.id);
    expect(r.errors).toHaveLength(2);
    const saved = useSessions.getState().history[0];
    expect(saved.title).toBe('自分の題');
    expect(saved.notion).toMatchObject({ status: 'failed', error: '合言葉が違います' });
  });
  test('AI に失敗してタイトルが空なら、最初の発言をタイトルにする', async () => {
    useSettings.getState().set({ openaiKey: 'k', aiMinutes: true, notionAuto: false });
    useSessions.setState({ current: newSession(), history: [] });
    useSessions.getState().addSegment({ t: 1, text: '予算の相談です。続き' });
    const ended = useSessions.getState().endCurrent({ keepEmptyTitle: true })!;
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 500 })));
    await finalizeSession(ended.id);
    expect(useSessions.getState().history[0].title).toBe('予算の相談です');
  });
});
