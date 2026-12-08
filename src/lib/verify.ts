// 「保存する」を押したときに、キーや合言葉が使えるかを確かめる
import { checkRelay } from '@/lib/minutes';

/** ok: 使える / warn: 確かめきれないが保存する / invalid: 使えないので保存しない */
export type Verdict = { status: 'ok' | 'warn' | 'invalid'; message: string };

export async function verifyOpenAiKey(key: string, baseUrl?: string): Promise<Verdict> {
  if (!key) return { status: 'ok', message: '空欄で保存しました' };
  let res: Response;
  try {
    res = await fetch(`${baseUrl || 'https://api.openai.com/v1'}/models`, { headers: { Authorization: `Bearer ${key}` } });
  } catch {
    return { status: 'warn', message: 'OpenAI につながらず、使えるキーかを確かめられませんでした。保存はしました' };
  }
  if (res.ok) return { status: 'ok', message: '使えるキーです' };
  if (res.status === 401) return { status: 'invalid', message: 'このキーは使えません(間違っているか、削除されています)。保存していません' };
  if (res.status === 429) return { status: 'warn', message: 'キーは有効ですが、利用上限か残高不足の可能性があります。保存はしました' };
  return { status: 'warn', message: `OpenAI から ${res.status} が返り、確かめきれませんでした。保存はしました` };
}

export async function verifyRelaySecret(url: string, secret: string): Promise<Verdict> {
  if (!secret) return { status: 'ok', message: '空欄で保存しました' };
  if (!url) return { status: 'warn', message: '中継の URL が空なので、確かめずに保存しました' };
  try {
    const db = await checkRelay({ notionRelayUrl: url, notionRelaySecret: secret });
    return { status: 'ok', message: `つながりました(書き込み先「${db}」)` };
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (/合言葉が違/.test(m)) return { status: 'invalid', message: '合言葉が違います。保存していません' };
    return { status: 'warn', message: `中継につながらず、確かめきれませんでした(${m})。保存はしました` };
  }
}
