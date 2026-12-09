// 記録を終えたあとの仕上げ: AI で議事録をまとめ(タイトルが空なら付ける)、Notion に送る
import { generateMinutes, matchCalendar, relayReady, sendToNotion, type CalendarMatch } from '@/lib/minutes';
import { getSettings } from '@/store/settings';
import { autoTitle, useSessions, type Session } from '@/store/sessions';

const find = (id: string): Session | undefined => {
  const { current, history } = useSessions.getState();
  return current.id === id ? current : history.find((h) => h.id === id);
};

export interface FinalizeResult { titled?: string; notionUrl?: string; errors: string[] }

/** AI で議事録をまとめる。タイトルが空のときだけ AI のタイトルを使う */
export async function summarizeSession(id: string, { force = false } = {}): Promise<string | undefined> {
  const s = getSettings();
  const session = find(id);
  if (!session || !session.segments.length || !s.openaiKey) return undefined;
  if (session.minutes && !force) return undefined;
  const { minutes } = await generateMinutes(session.segments, s);
  // まとめている間に名前を変えられていたら、そちらを優先する
  const latestTitle = find(id)?.title || '';
  const title = latestTitle || minutes.title;
  useSessions.getState().patch(id, { minutes, title });
  return latestTitle ? undefined : minutes.title || undefined;
}

/** 名前が自動で付いたもの(空・AI の見出し・最初の発言)なら true。自分で付けた名前は予定名で上書きしない */
export function titleIsAuto(session: Session): boolean {
  return !session.title || session.title === session.minutes?.title || session.title === autoTitle(session);
}

export async function pushToNotion(id: string): Promise<string> {
  const s = getSettings();
  const session = find(id);
  if (!session) throw new Error('記録が見つかりません');
  if (!relayReady(s)) throw new Error('設定の「Notion 連携」で中継の URL と合言葉を入れてください');
  useSessions.getState().patch(id, { notion: { status: 'sending', at: new Date().toISOString() } });
  try {
    // カレンダーの予定と照らし合わせる。うまくいかなくても議事録は送る(「未照合」になり、翌朝のタスクが拾う)
    let calendar: CalendarMatch | undefined;
    try { calendar = await matchCalendar(session, s); } catch { calendar = undefined; }
    let sending = session;
    const hit = calendar?.status === '一致' ? calendar.events[0] : undefined;
    if (hit && titleIsAuto(session)) {
      // 自分で付けた名前でなければ、予定名を会議名にする
      useSessions.getState().patch(id, { title: hit.title });
      sending = { ...session, title: hit.title };
    }
    const url = await sendToNotion(sending, s, calendar);
    useSessions.getState().patch(id, { notion: { status: 'sent', url, at: new Date().toISOString() } });
    return url;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    useSessions.getState().patch(id, { notion: { status: 'failed', error, at: new Date().toISOString() } });
    throw e;
  }
}

/** 終了直後に呼ぶ。設定に従って AI のまとめと Notion への送信を行う(失敗しても記録は残る) */
export async function finalizeSession(id: string): Promise<FinalizeResult> {
  const s = getSettings();
  const out: FinalizeResult = { errors: [] };
  if (s.aiMinutes && s.openaiKey) {
    try { out.titled = await summarizeSession(id); } catch (e) {
      out.errors.push(`AI のまとめ: ${e instanceof Error ? e.message : e}`);
      // まとめられなかったら、従来どおり最初の発言をタイトルにする
      const session = find(id);
      if (session && !session.title) useSessions.getState().patch(id, { title: autoTitle(session) });
    }
  }
  if (s.notionAuto && relayReady(s)) {
    try { out.notionUrl = await pushToNotion(id); } catch (e) { out.errors.push(`Notion: ${e instanceof Error ? e.message : e}`); }
  }
  return out;
}
