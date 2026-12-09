// Google カレンダーの「iCal 形式の非公開アドレス」を読み、録音と時間の重なる予定を探す
//
// 秘密の値(wrangler secret put で登録):
//   CALENDAR_ICS_URL … カレンダーの設定にある「iCal 形式の非公開アドレス」
// 設定値(任意):
//   CALENDAR_TZ      … タイムゾーンの書かれていない予定に使う(既定 Asia/Tokyo)

const MIN = 60 * 1000;
const NEAR = 30 * MIN; // 開始時刻がこの範囲なら候補にする
const LONG = 4 * 60 * MIN; // これより長い予定(稼働時間の枠など)は会議として扱わない

// ---- 時刻 ----

const dtf = new Map();
function offsetAt(tz, ms) {
  let f = dtf.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    dtf.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** その土地の日時(壁時計)を UTC のミリ秒にする */
export function zonedToUtc(y, mo, d, h, mi, s, tz) {
  const guess = Date.UTC(y, mo, d, h, mi, s);
  let t = guess - offsetAt(tz, guess);
  t = guess - offsetAt(tz, t);
  return t;
}

function validTz(tz) {
  try { offsetAt(tz, 0); return true; } catch { return false; }
}

/** DTSTART などの値を { allDay, wall:{y,mo,d,h,mi,s}, tz, utc } にする */
function parseDate(value, params, defTz) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  if (!m[4]) return { allDay: true, wall: { y, mo, d, h: 0, mi: 0, s: 0 }, tz: defTz, utc: Date.UTC(y, mo, d) };
  const [h, mi, s] = [Number(m[4]), Number(m[5]), Number(m[6])];
  if (m[7]) return { allDay: false, wall: null, tz: 'UTC', utc: Date.UTC(y, mo, d, h, mi, s) };
  const tz = params.TZID && validTz(params.TZID) ? params.TZID : defTz;
  return { allDay: false, wall: { y, mo, d, h, mi, s }, tz, utc: zonedToUtc(y, mo, d, h, mi, s, tz) };
}

function parseDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v || '').trim());
  if (!m) return 0;
  const n = (i) => Number(m[i] || 0);
  return ((n(2) * 7 + n(3)) * 24 * 3600 + n(4) * 3600 + n(5) * 60 + n(6)) * 1000 * (m[1] === '-' ? -1 : 1);
}

// ---- iCal の読み取り ----

const unescape = (s) => s.replace(/\\([nN,;\\])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));

function parseLine(line) {
  // 名前;引数=値;引数="値":本文  (本文の中の : はそのまま)
  let i = 0, inQ = false;
  for (; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQ = !inQ;
    else if (c === ':' && !inQ) break;
  }
  const head = line.slice(0, i), value = line.slice(i + 1);
  const [name, ...ps] = head.split(';');
  const params = {};
  for (const p of ps) {
    const k = p.indexOf('=');
    if (k > 0) params[p.slice(0, k).toUpperCase()] = p.slice(k + 1).replace(/^"|"$/g, '');
  }
  return { name: name.toUpperCase(), params, value };
}

const DAY = 86400000;
/** 日付の文字列(YYYYMMDD…)がざっと範囲内にあるか。タイムゾーンの差は前後1日の余裕で吸収する */
function roughlyWithin(v, from, to) {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
  if (!m) return true;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return t >= from - 2 * DAY && t <= to + DAY;
}

/**
 * VEVENT を読み出す。window({from, to})を渡すと、繰り返しでない予定のうち
 * 明らかに範囲外のものは細かく読まずに飛ばす(何年分もあるカレンダーで重くならないように)
 */
export function parseEvents(ics, defTz = 'Asia/Tokyo', window = null) {
  const text = String(ics).replace(/\r?\n[ \t]/g, '');
  const out = [];
  const parts = text.split('BEGIN:VEVENT');
  for (let k = 1; k < parts.length; k++) {
    const body = parts[k].split('END:VEVENT')[0];
    if (window && !body.includes('\nRRULE')) {
      const dates = [...body.matchAll(/\n(?:DTSTART|RECURRENCE-ID)[^:\n]*:(\d{8})/g)].map((m) => m[1]);
      if (dates.length && !dates.some((v) => roughlyWithin(v, window.from, window.to))) continue;
    }
    const ev = { attendees: [], exdates: [] };
    let startRaw = null, endRaw = null;
    for (const raw of body.split(/\r?\n/)) {
      if (!raw) continue;
      const { name, params, value } = parseLine(raw);
      switch (name) {
        case 'UID': ev.uid = value; break;
        case 'SUMMARY': ev.title = unescape(value).trim(); break;
        case 'DESCRIPTION': ev.description = unescape(value); break;
        case 'LOCATION': ev.location = unescape(value).trim(); break;
        case 'STATUS': ev.status = value.toUpperCase(); break;
        case 'DTSTART': startRaw = [value, params]; break;
        case 'DTEND': endRaw = [value, params]; break;
        case 'DURATION': ev.duration = parseDuration(value); break;
        case 'RRULE': ev.rrule = value; break;
        case 'RECURRENCE-ID': { const d = parseDate(value, params, defTz); if (d) ev.recurrenceId = d.utc; break; }
        case 'EXDATE':
          for (const v of value.split(',')) { const d = parseDate(v, params, defTz); if (d) ev.exdates.push(d.utc); }
          break;
        case 'ATTENDEE': {
          if (params.PARTSTAT === 'DECLINED') break;
          if (params.CUTYPE && params.CUTYPE !== 'INDIVIDUAL') break;
          const email = value.replace(/^mailto:/i, '').trim().toLowerCase();
          ev.attendees.push({ name: (params.CN || '').trim(), email });
          break;
        }
        default: break;
      }
    }
    if (!startRaw) continue;
    ev.start = parseDate(startRaw[0], startRaw[1], defTz);
    if (!ev.start) continue;
    const end = endRaw ? parseDate(endRaw[0], endRaw[1], defTz) : null;
    ev.length = end ? end.utc - ev.start.utc : (ev.duration ?? (ev.start.allDay ? 24 * 3600 * 1000 : 0));
    out.push(ev);
  }
  return out;
}

// ---- 繰り返し(RRULE)の展開 ----

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function parseRule(s) {
  const r = {};
  for (const kv of String(s).split(';')) {
    const [k, v] = kv.split('=');
    if (k && v != null) r[k.toUpperCase()] = v;
  }
  return r;
}

const daysInMonth = (y, mo) => new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();

/** その月の BYDAY(例: 2TU, -1FR, MO)に当たる日を返す */
function monthDaysByDay(y, mo, byday) {
  const n = daysInMonth(y, mo);
  const out = [];
  for (const spec of byday) {
    const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(spec);
    if (!m) continue;
    const wd = DAYS.indexOf(m[2]);
    const hits = [];
    for (let d = 1; d <= n; d++) if (new Date(Date.UTC(y, mo, d)).getUTCDay() === wd) hits.push(d);
    if (!m[1]) out.push(...hits);
    else {
      const i = Number(m[1]);
      const d = i > 0 ? hits[i - 1] : hits[hits.length + i];
      if (d) out.push(d);
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** 繰り返しの予定を [from, to] の範囲で展開し、開始時刻(UTC ミリ秒)の配列を返す */
export function expand(ev, from, to) {
  const s = ev.start;
  if (!ev.rrule) return s.utc <= to && s.utc + ev.length >= from ? [s.utc] : [];
  const r = parseRule(ev.rrule);
  const freq = r.FREQ;
  const interval = Math.max(1, Number(r.INTERVAL) || 1);
  const count = r.COUNT ? Number(r.COUNT) : Infinity;
  const until = r.UNTIL ? parseDate(r.UNTIL, {}, s.tz)?.utc ?? Infinity : Infinity;
  const w = s.wall || (() => {
    const d = new Date(s.utc);
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() };
  })();
  // 時差は最初の回のものでざっと計算し、範囲の近くの回だけ正確に計算する(夏時間の切り替えに対応しつつ軽くするため)
  const off0 = s.tz === 'UTC' ? 0 : Date.UTC(w.y, w.mo, w.d, w.h, w.mi, w.s) - s.utc;
  const at = (y, mo, d) => {
    const approx = Date.UTC(y, mo, d, w.h, w.mi, w.s) - off0;
    if (s.tz === 'UTC' || approx < from - 2 * DAY || approx > to + 2 * DAY) return approx;
    return zonedToUtc(y, mo, d, w.h, w.mi, w.s, s.tz);
  };
  const ex = new Set(ev.exdates);
  const out = [];
  let n = 0;
  const emit = (t) => {
    if (t < s.utc) return true;
    if (t > until || n >= count) return false;
    n++;
    if (t > to) return false;
    if (t + ev.length >= from && !ex.has(t)) out.push(t);
    return true;
  };
  const byday = r.BYDAY ? r.BYDAY.split(',') : null;
  const bymd = r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number) : null;
  // 回数の指定がなければ、範囲の少し手前まで一気に進める
  let i0 = 0;
  if (count === Infinity && from > s.utc) {
    const period = freq === 'DAILY' ? interval * DAY : freq === 'WEEKLY' ? interval * 7 * DAY : 0;
    if (period) i0 = Math.max(0, Math.floor((from - s.utc) / period) - 2);
    else if (freq === 'MONTHLY') i0 = Math.max(0, Math.floor((from - s.utc) / (31 * DAY) / interval) - 2);
    else if (freq === 'YEARLY') i0 = Math.max(0, Math.floor((from - s.utc) / (366 * DAY) / interval) - 1);
  }
  for (let i = i0; i < i0 + 20000; i++) {
    let days = [];
    let base;
    if (freq === 'DAILY') {
      base = new Date(Date.UTC(w.y, w.mo, w.d + i * interval));
      days = [[base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()]];
    } else if (freq === 'WEEKLY') {
      const wkst = DAYS.indexOf(r.WKST || 'MO');
      const first = new Date(Date.UTC(w.y, w.mo, w.d));
      const back = (first.getUTCDay() - wkst + 7) % 7;
      base = new Date(Date.UTC(w.y, w.mo, w.d - back + i * 7 * interval));
      const wds = byday ? byday.map((x) => DAYS.indexOf(x.slice(-2))).filter((x) => x >= 0) : [first.getUTCDay()];
      for (let k = 0; k < 7; k++) {
        const d = new Date(base.getTime() + k * 86400000);
        if (wds.includes(d.getUTCDay())) days.push([d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()]);
      }
    } else if (freq === 'MONTHLY') {
      const y = w.y + Math.floor((w.mo + i * interval) / 12), mo = (w.mo + i * interval) % 12;
      base = new Date(Date.UTC(y, mo, 1));
      const n2 = daysInMonth(y, mo);
      const ds = byday ? monthDaysByDay(y, mo, byday) : (bymd || [w.d]).map((d) => (d < 0 ? n2 + d + 1 : d)).filter((d) => d >= 1 && d <= n2);
      days = ds.map((d) => [y, mo, d]);
    } else if (freq === 'YEARLY') {
      const y = w.y + i * interval;
      base = new Date(Date.UTC(y, w.mo, 1));
      if (w.d <= daysInMonth(y, w.mo)) days = [[y, w.mo, w.d]];
    } else {
      // 対応していない繰り返し(HOURLY など)は最初の回だけ扱う
      return s.utc <= to && s.utc + ev.length >= from ? [s.utc] : [];
    }
    if (base.getTime() > to + 86400000 * 2) break;
    let go = true;
    for (const [y, mo, d] of days) if (!(go = emit(at(y, mo, d)))) break;
    if (!go) break;
  }
  return out;
}

/** 範囲内の予定を一つずつの回(インスタンス)にする。繰り返しの変更・取り消しも反映する */
export function instancesBetween(events, from, to) {
  const overrides = new Map();
  for (const ev of events) if (ev.recurrenceId != null && ev.uid) overrides.set(`${ev.uid}@${ev.recurrenceId}`, ev);
  const out = [];
  for (const ev of events) {
    if (ev.recurrenceId != null) continue;
    for (const t of expand(ev, from, to)) {
      const o = overrides.get(`${ev.uid}@${t}`);
      if (o) continue; // 変更された回は下で別に扱う
      out.push({ ...ev, startUtc: t, endUtc: t + ev.length });
    }
  }
  for (const o of overrides.values()) {
    if (o.start.utc <= to && o.start.utc + o.length >= from) out.push({ ...o, startUtc: o.start.utc, endUtc: o.start.utc + o.length });
  }
  return out.filter((e) => e.status !== 'CANCELLED' && !e.start.allDay);
}

// ---- 照合 ----

/** 非公開アドレスからカレンダーの持ち主(自分)のメールを取り出す。出席者から自分を外すのに使う */
export function ownerFromUrl(url) {
  const m = /\/calendar\/ical\/([^/]+)\//.exec(String(url || ''));
  try { return m ? decodeURIComponent(m[1]).toLowerCase() : ''; } catch { return ''; }
}

const cleanDescription = (s) => String(s || '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .split(/-::~:~::~/)[0] // Google Meet の参加案内から後ろは省く
  .replace(/\n{3,}/g, '\n\n').trim().slice(0, 1500);

function view(e, owner) {
  const seen = new Set();
  const attendees = [];
  for (const a of e.attendees) {
    if (!a.email || a.email === owner || seen.has(a.email)) continue;
    seen.add(a.email);
    attendees.push(a.name && a.name !== a.email ? a.name : a.email.split('@')[0]);
  }
  return {
    title: e.title || '(無題の予定)',
    start: new Date(e.startUtc).toISOString(),
    end: new Date(e.endUtc).toISOString(),
    location: e.location || '',
    attendees,
    description: cleanDescription(e.description),
  };
}

/**
 * 録音 [start, end] に当てはまる予定を選ぶ。
 * 時間が重なるか、開始が前後30分以内の予定を候補にし、1件なら「一致」、
 * 重なりが他の倍以上ある予定がはっきり1件なら「一致」、それ以外で複数なら「候補複数」、なければ「該当なし」。
 */
export function matchRecording(instances, start, end, owner = '') {
  const s = start, e = Math.max(end, start + MIN);
  const scored = instances
    .filter((ev) => ev.endUtc - ev.startUtc <= LONG)
    .map((ev) => {
      const overlap = Math.max(0, Math.min(e, ev.endUtc) - Math.max(s, ev.startUtc));
      const union = Math.max(e, ev.endUtc) - Math.min(s, ev.startUtc);
      return { ev, overlap, score: union > 0 ? overlap / union : 0, near: Math.abs(ev.startUtc - s) <= NEAR };
    })
    .filter((x) => x.overlap > 0 || x.near)
    .sort((a, b) => b.score - a.score || Math.abs(a.ev.startUtc - s) - Math.abs(b.ev.startUtc - s));
  if (!scored.length) return { status: '該当なし', events: [] };
  const [best, second] = scored;
  if (!second || (best.score > 0 && best.score >= second.score * 2)) return { status: '一致', events: [view(best.ev, owner)] };
  return { status: '候補複数', events: scored.slice(0, 5).map((x) => view(x.ev, owner)) };
}

/** 中継の /calendar から呼ぶ。カレンダーを取りに行き、照合結果を返す */
export async function lookupCalendar(env, start, end) {
  if (!env.CALENDAR_ICS_URL) return { status: '未照合', events: [], note: '中継にカレンダーのアドレスが登録されていません' };
  const res = await fetch(env.CALENDAR_ICS_URL, { cf: { cacheTtl: 300 } });
  if (!res.ok) throw new Error(`カレンダー ${res.status}`);
  const tz = env.CALENDAR_TZ || 'Asia/Tokyo';
  const from = start - 6 * 3600 * 1000, to = end + 6 * 3600 * 1000;
  const events = parseEvents(await res.text(), tz, { from, to });
  const inst = instancesBetween(events, from, to);
  return matchRecording(inst, start, end, ownerFromUrl(env.CALENDAR_ICS_URL));
}
