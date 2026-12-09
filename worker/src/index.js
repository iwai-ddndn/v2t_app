// 会議メモ → Notion「議事録」への中継(Cloudflare Workers)
//
// ブラウザから Notion API へは直接書けない(CORS 非対応・トークンが丸見えになる)ため、
// Notion のトークンはこの中継だけが持ち、アプリは合言葉(RELAY_SECRET)で中継を呼ぶ。
//
// 秘密の値(wrangler secret put で登録):
//   NOTION_TOKEN   … Notion の内部インテグレーションのトークン
//   RELAY_SECRET   … アプリの設定に入れる合言葉(24文字以上を推奨)
//   CALENDAR_ICS_URL … (任意)Google カレンダーの「iCal 形式の非公開アドレス」。あれば送信時に予定と照合する
// 設定値(wrangler.toml の [vars]):
//   NOTION_DATA_SOURCE_ID … 議事録データソースの ID
//   ALLOWED_ORIGINS       … 呼び出しを許すアプリの配信元(カンマ区切り)

import { lookupCalendar } from './calendar.js';

const NOTION_VERSION = '2025-09-03';
const CHUNK = 1900; // rich_text 1 要素の上限(2000字)に余裕を持たせる
const KINDS = ['社内', '取引先', '1on1', 'その他'];

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (!env.NOTION_TOKEN || !env.RELAY_SECRET) return json({ error: '中継の設定(NOTION_TOKEN / RELAY_SECRET)が済んでいません' }, 500);
    if (!(await authorized(request, env.RELAY_SECRET))) return json({ error: '合言葉が違います' }, 401);

    const url = new URL(request.url);
    try {
      if (request.method === 'GET' && url.pathname === '/health') {
        const ds = await notion(env, 'GET', `/data_sources/${env.NOTION_DATA_SOURCE_ID}`);
        return json({ ok: true, database: (ds.title || []).map((t) => t.plain_text).join('') || ds.id });
      }
      if (request.method === 'POST' && url.pathname === '/calendar') {
        // 録音の時間に当てはまる予定を探す。重い処理なので議事録の作成とは別のリクエストにしている
        const body = await request.json().catch(() => ({}));
        const start = Date.parse(body.start), end = Date.parse(body.end);
        if (!Number.isFinite(start) || !Number.isFinite(end)) return json({ error: '録音の時刻が読めません' }, 400);
        return json(await lookupCalendar(env, start, end));
      }
      if (request.method === 'POST' && url.pathname === '/minutes') {
        const body = await request.json();
        if (!body || typeof body.transcript !== 'string') return json({ error: '送られた内容が読めません' }, 400);
        const page = await createMinutesPage(env, body);
        return json({ ok: true, url: page.url, id: page.id });
      }
      return json({ error: 'そのような操作はありません' }, 404);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : String(e) }, 502);
    }
  },
};

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin);
  return {
    ...(ok ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/** 合言葉を時間差の出ない方法で比べる */
async function authorized(request, secret) {
  const got = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([got, secret].map((v) => crypto.subtle.digest('SHA-256', enc.encode(v))));
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return got.length > 0 && diff === 0;
}

async function notion(env, method, path, body) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://api.notion.com/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${env.NOTION_TOKEN}`, 'Notion-Version': NOTION_VERSION, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, Math.min(Number(res.headers.get('Retry-After') || attempt + 1) * 1000, 10000)));
      continue;
    }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Notion ${res.status}: ${j.message || ''}`.trim());
    return j;
  }
  throw new Error('Notion が混み合っています。少し待ってからもう一度送ってください');
}

// ---- ページの組み立て ----

const text = (s) => {
  s = String(s || '').trim();
  if (!s) return [];
  return [{ type: 'text', text: { content: s.length > 2000 ? `${s.slice(0, 1999)}…` : s } }];
};
const block = (type, s, extra = {}) => ({ object: 'block', type, [type]: { rich_text: text(s), ...extra } });
const strs = (v) => (Array.isArray(v) ? v.map((x) => String(x || '').trim()).filter(Boolean) : []);
const todoText = (t) => `${String(t.text || '').trim()}${t.due ? `(期限 ${t.due})` : ''}`;

export function chunks(s, size = CHUNK) {
  const out = [];
  let buf = '';
  for (let line of String(s).split('\n')) {
    line += '\n';
    while (line.length > size) {
      if (buf) { out.push(buf); buf = ''; }
      out.push(line.slice(0, size));
      line = line.slice(size);
    }
    if (buf.length + line.length > size) { out.push(buf); buf = ''; }
    buf += line;
  }
  if (buf.trim()) out.push(buf);
  return out.map((c) => c.replace(/\n+$/, '')).filter((c) => c.trim());
}

export function buildPage(env, b) {
  const summary = strs(b.summary), decisions = strs(b.decisions);
  const todos = Array.isArray(b.todos) ? b.todos.filter((t) => t && String(t.text || '').trim()) : [];
  const kind = KINDS.includes(b.kind) ? b.kind : 'その他';
  const start = new Date(b.startedAt || Date.now());
  const end = new Date(start.getTime() + Math.max(0, Number(b.durationSec) || 0) * 1000);
  const cal = calendarOf(b.calendar);
  const hit = cal.status === '一致' ? cal.events[0] : null;
  // 参加者は予定の出席者を先に、AI が発言から拾った名前を後に並べる(重複は除く)
  const participants = [...new Set([...(hit ? hit.attendees : []), ...strs(b.participants)])];
  const calText = calendarText(cal);

  const properties = {
    会議名: { title: text(b.title || '会議') },
    日時: { date: { start: start.toISOString(), ...(end > start ? { end: end.toISOString() } : {}) } },
    種別: { select: { name: kind } },
    参加者: { rich_text: text(participants.join('、')) },
    カレンダー照合: { select: { name: cal.status } },
    ...(calText ? { カレンダー予定: { rich_text: text(calText) } } : {}),
    文字起こし元: { select: { name: '会議メモ' } },
    決定事項: { rich_text: text(decisions.map((d) => `・${d}`).join('\n')) },
    ToDo: { rich_text: text(todos.map((t) => `・${todoText(t)}`).join('\n')) },
    記録者: { select: { name: '自分' } },
  };

  const children = [];
  if (hit) {
    children.push(block('heading_2', 'カレンダーの予定'));
    children.push(block('bulleted_list_item', `${hit.title}(${span(hit.start, hit.end)})`));
    if (hit.location) children.push(block('bulleted_list_item', `場所: ${hit.location}`));
    if (hit.attendees.length) children.push(block('bulleted_list_item', `出席者: ${hit.attendees.join('、')}`));
    if (b.aiTitle && b.aiTitle !== b.title) children.push(block('bulleted_list_item', `AI が付けた見出し: ${b.aiTitle}`));
    if (hit.description) children.push(...chunks(hit.description).map((c) => block('quote', c)));
  }
  children.push(block('heading_2', '要点'));
  children.push(...(summary.length ? summary.map((s) => block('bulleted_list_item', s)) : [block('paragraph', '(なし)')]));
  children.push(block('heading_2', '決定事項'));
  children.push(...(decisions.length ? decisions.map((s) => block('bulleted_list_item', s)) : [block('paragraph', '(なし)')]));
  children.push(block('heading_2', 'ToDo'));
  children.push(...(todos.length ? todos.map((t) => block('to_do', todoText(t), { checked: false })) : [block('paragraph', '(なし)')]));
  const flags = strs(b.flags);
  if (flags.length) children.push(block('paragraph', `印をつけた位置: ${flags.join('、')}`));
  children.push(block('heading_2', '文字起こし'));
  children.push(...chunks(b.transcript).map((c) => block('paragraph', c)));

  return {
    parent: { type: 'data_source_id', data_source_id: env.NOTION_DATA_SOURCE_ID },
    properties,
    children,
  };
}

// ---- カレンダー照合の結果 ----

const CAL_STATUSES = ['一致', '候補複数', '該当なし', '未照合'];

/** アプリから届いた照合結果を確かめる(なければ未照合。翌朝の取り込みタスクが拾う) */
function calendarOf(c) {
  if (!c || !CAL_STATUSES.includes(c.status)) return { status: '未照合', events: [] };
  const events = (Array.isArray(c.events) ? c.events : []).filter((e) => e && e.title && !Number.isNaN(Date.parse(e.start))).map((e) => ({
    title: String(e.title).slice(0, 200),
    start: e.start,
    end: Number.isNaN(Date.parse(e.end)) ? e.start : e.end,
    location: String(e.location || '').slice(0, 300),
    attendees: strs(e.attendees).slice(0, 50),
    description: String(e.description || '').slice(0, 1500),
  }));
  if (c.status === '一致' && !events.length) return { status: '未照合', events: [] };
  return { status: c.status, events };
}

const jst = (iso, opts) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', ...opts }).format(new Date(iso));
export const span = (a, b) => `${jst(a, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}〜${jst(b, { hour: '2-digit', minute: '2-digit' })}`;

export function calendarText(cal) {
  if (cal.status === '一致' || cal.status === '候補複数') return cal.events.map((e) => `${e.title}(${span(e.start, e.end)})`).join(' / ');
  if (cal.status === '該当なし') return '録音の前後30分に会議の予定なし';
  return '';
}

async function createMinutesPage(env, b) {
  const { children, ...rest } = buildPage(env, b);
  // 1 回のリクエストで送れるブロックは 100 個まで。残りは後から追記する
  const page = await notion(env, 'POST', '/pages', { ...rest, children: children.slice(0, 100) });
  for (let i = 100; i < children.length; i += 100) {
    await notion(env, 'PATCH', `/blocks/${page.id}/children`, { children: children.slice(i, i + 100) });
  }
  return page;
}
