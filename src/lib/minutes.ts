// 記録の終了時に、AI でタイトル・要点・決定事項・ToDo をまとめ、Notion への中継に送る
import type { MeetingKind, Minutes, Segment, Session } from '@/store/sessions';
import { fmtTime } from '@/lib/format';

const KINDS: MeetingKind[] = ['社内', '取引先', '1on1', 'その他'];

const SYSTEM = [
  '会議の自動文字起こし(誤認識を含む)を読み、議事録の材料を JSON で返す。',
  '出力は次のキーだけを持つ JSON オブジェクト。',
  '- title: 内容を表す短い日本語タイトル(20文字程度)。相手名・案件名が分かれば入れる。日付は入れない',
  '- kind: "社内" / "取引先" / "1on1" / "その他" のどれか。社外の相手との打ち合わせは取引先、二者の定例面談は1on1、判断できなければその他',
  '- participants: 発言から分かる参加者名の配列。分からなければ空配列',
  '- summary: 要点の配列(3〜7個、各1行)',
  '- decisions: はっきり合意・決定したことの配列。検討中・提案段階は入れない。なければ空配列',
  '- todos: 「やる」と明言された行動の配列。各要素は {"text": "内容(担当者が分かれば含める)", "due": "YYYY-MM-DD または null"}',
  '話されていないことを補わない。誤認識と思われる語は文脈で補正してよいが、自信がない固有名詞は「(聞き取りに自信なし)」を添える。',
].join('\n');

export interface MinutesSettings { openaiKey: string; openaiBaseUrl?: string; summaryModel?: string }

/** 区間を「[mm:ss] 本文」の行にする */
export function transcriptLines(segments: Segment[]): string {
  return segments.map((s) => `[${fmtTime(s.t)}] ${s.speaker != null ? `話者${s.speaker}: ` : ''}${s.text}`).join('\n');
}

/** AI の応答を Minutes に整える(足りない・おかしい値は既定値にする) */
export function normalizeMinutes(raw: unknown): Minutes {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const strs = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : []);
  const todos = Array.isArray(o.todos)
    ? o.todos.map((t) => {
      const r = (t && typeof t === 'object' ? t : { text: t }) as Record<string, unknown>;
      const due = typeof r.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.due) ? r.due : null;
      return { text: String(r.text ?? '').trim(), due };
    }).filter((t) => t.text)
    : [];
  const kind = KINDS.includes(o.kind as MeetingKind) ? (o.kind as MeetingKind) : 'その他';
  return {
    title: String(o.title ?? '').trim().slice(0, 60),
    kind,
    participants: strs(o.participants),
    summary: strs(o.summary),
    decisions: strs(o.decisions),
    todos,
  };
}

export async function generateMinutes(segments: Segment[], settings: MinutesSettings): Promise<{ minutes: Minutes; usd: number }> {
  const text = transcriptLines(segments);
  // 長い会議は頭と末尾を残して中間を省く(モデルの入力上限と費用の保険)
  const body = text.length > 120000 ? `${text.slice(0, 60000)}\n…(中略)…\n${text.slice(-60000)}` : text;
  const res = await fetch(`${settings.openaiBaseUrl || 'https://api.openai.com/v1'}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${settings.openaiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: settings.summaryModel || 'gpt-5-mini',
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: body },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  const u = j.usage || {};
  const usd = ((u.prompt_tokens || 0) * 0.25 + (u.completion_tokens || 0) * 2) / 1e6;
  let parsed: unknown = {};
  try { parsed = JSON.parse(j.choices?.[0]?.message?.content || '{}'); } catch { /* 空として扱う */ }
  return { minutes: normalizeMinutes(parsed), usd };
}

// ---- Notion への中継 ----

export interface RelaySettings { notionRelayUrl: string; notionRelaySecret: string }

export const relayReady = (s: RelaySettings) => Boolean(s.notionRelayUrl.trim() && s.notionRelaySecret.trim());

const endpoint = (s: RelaySettings, path: string) => `${s.notionRelayUrl.trim().replace(/\/+$/, '')}${path}`;

export type CalendarStatus = '一致' | '候補複数' | '該当なし' | '未照合';
export interface CalendarEvent { title: string; start: string; end: string; location: string; attendees: string[]; description: string }
export interface CalendarMatch { status: CalendarStatus; events: CalendarEvent[]; note?: string }

/** 録音の時間に当てはまるカレンダーの予定を中継に探してもらう */
export async function matchCalendar(session: Session, s: RelaySettings): Promise<CalendarMatch> {
  const start = new Date(session.createdAt);
  const end = new Date(start.getTime() + Math.max(0, session.durationSec) * 1000);
  const res = await fetch(endpoint(s, '/calendar'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${s.notionRelaySecret.trim()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ start: start.toISOString(), end: end.toISOString() }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `中継 ${res.status}`);
  if (!['一致', '候補複数', '該当なし', '未照合'].includes(j.status) || !Array.isArray(j.events)) throw new Error('中継の照合結果が読めません');
  return j as CalendarMatch;
}

/** 中継に送る中身。中継側はこれを Notion「議事録」のページに組み立てる */
export function buildRelayPayload(session: Session, calendar?: CalendarMatch) {
  const m = session.minutes;
  return {
    calendar,
    aiTitle: m?.title || '',
    id: session.id,
    title: session.title || m?.title || '会議',
    startedAt: session.createdAt,
    durationSec: Math.round(session.durationSec),
    kind: m?.kind ?? 'その他',
    participants: m?.participants ?? [],
    summary: m?.summary ?? [],
    decisions: m?.decisions ?? [],
    todos: m?.todos ?? [],
    flags: session.flags.map((f) => fmtTime(f)),
    transcript: transcriptLines(session.segments),
  };
}

export async function sendToNotion(session: Session, s: RelaySettings, calendar?: CalendarMatch): Promise<string> {
  const res = await fetch(endpoint(s, '/minutes'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${s.notionRelaySecret.trim()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(buildRelayPayload(session, calendar)),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `中継 ${res.status}`);
  return j.url as string;
}

/** 中継と Notion につながるかを確かめる。成功時は書き込み先の名前を返す */
export async function checkRelay(s: RelaySettings): Promise<string> {
  const res = await fetch(endpoint(s, '/health'), { headers: { Authorization: `Bearer ${s.notionRelaySecret.trim()}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `中継 ${res.status}`);
  return j.database as string;
}
