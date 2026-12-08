// 設定を別の端末へ移す(QR コード / リンク)。
//
// ・中身は AES-256-GCM で暗号化する。鍵は「開くパスワード」で開けたときの本体の鍵(v2t.gateKey)から HKDF で作る。
//   そのため、パスワードを知らない人が QR を見ても中身は読めない。
// ・本体の鍵は配信のたびに変わるので、移す側と受け取る側が同じ版のアプリを開いている必要がある。
// ・作ってから 10 分で無効になる。
// ・コードはどのサーバーにも送らない(URL の # 以降はブラウザの外に出ない)。
import { DEFAULT_SETTINGS, type Settings } from '@/store/settings';

export const GATE_KEY = 'v2t.gateKey';
export const TRANSFER_TTL_MS = 10 * 60 * 1000;
const VERSION = 1;
const INFO = new TextEncoder().encode('v2t-settings-transfer-v1');

/** 他の端末へ移す設定。端末ごとに違ってよいもの(入力元・文字の大きさ・テーマなど)は移さない */
export const TRANSFER_FIELDS = [
  'engine', 'lang',
  'openaiKey', 'openaiModel', 'openaiBaseUrl', 'chunkMin', 'chunkMax', 'summaryModel',
  'sonioxKey', 'sonioxModel', 'diarize',
  'normalize', 'glossary', 'catchupRange', 'yenPerUsd',
  'aiMinutes', 'notionRelayUrl', 'notionRelaySecret', 'notionAuto',
] as const satisfies readonly (keyof Settings)[];

export type TransferField = (typeof TRANSFER_FIELDS)[number];
export type TransferSettings = Partial<Pick<Settings, TransferField>>;

export class TransferError extends Error {}

const b64uEncode = (u8: Uint8Array) => {
  let s = '';
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64uDecode = (s: string) => {
  const t = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

/** 開くパスワードで開いたときに保存される本体の鍵(この端末で開いていなければ null) */
export function getGateKey(): string | null {
  try { return localStorage.getItem(GATE_KEY) || sessionStorage.getItem(GATE_KEY); } catch { return null; }
}

async function deriveKey(gateKeyB64: string, usage: KeyUsage) {
  const raw = Uint8Array.from(atob(gateKeyB64), (c) => c.charCodeAt(0));
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: INFO }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

/** 移す設定を取り出す。QR を小さくするため、既定値のままの項目は入れない(受け取る側で既定値に戻す) */
export function pickTransferable(s: Settings, { withGlossary = true } = {}): TransferSettings {
  const out: Record<string, unknown> = {};
  for (const k of TRANSFER_FIELDS) {
    if (!withGlossary && k === 'glossary') continue;
    if (s[k] !== DEFAULT_SETTINGS[k]) out[k] = s[k];
  }
  return out as TransferSettings;
}

/** 受け取った設定を、元の端末と同じ状態にする(入っていない項目は既定値) */
export function completeTransfer(data: TransferSettings): Required<TransferSettings> {
  const out: Record<string, unknown> = {};
  for (const k of TRANSFER_FIELDS) out[k] = data[k] ?? DEFAULT_SETTINGS[k];
  return out as Required<TransferSettings>;
}

export async function makeTransferCode(data: TransferSettings, gateKeyB64: string, now = Date.now()): Promise<string> {
  const key = await deriveKey(gateKeyB64, 'encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const pt = new TextEncoder().encode(JSON.stringify({ exp: now + TRANSFER_TTL_MS, s: data }));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt));
  const out = new Uint8Array(1 + iv.length + ct.length);
  out[0] = VERSION; out.set(iv, 1); out.set(ct, 1 + iv.length);
  return b64uEncode(out);
}

export async function readTransferCode(code: string, gateKeyB64: string, now = Date.now()): Promise<TransferSettings> {
  let bytes: Uint8Array;
  try { bytes = b64uDecode(code.trim()); } catch { throw new TransferError('設定のコードを読み取れませんでした。QR コードを読み直すか、リンクを最後までコピーしてください'); }
  if (bytes.length < 1 + 12 + 16 || bytes[0] !== VERSION) throw new TransferError('設定のコードを読み取れませんでした。QR コードを読み直すか、リンクを最後までコピーしてください');
  let json: { exp: number; s: Record<string, unknown> };
  try {
    const key = await deriveKey(gateKeyB64, 'decrypt');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(1, 13) }, key, bytes.slice(13));
    json = JSON.parse(new TextDecoder().decode(pt));
  } catch {
    throw new TransferError('この端末のアプリと、コードを作った端末のアプリの版が違うため開けません。両方の端末でページを再読み込みしてから、QR コードを作り直してください');
  }
  if (!json || typeof json.exp !== 'number' || now > json.exp) throw new TransferError('有効期限(10分)が切れています。元の端末で QR コードを作り直してください');
  // 決まった項目だけを、決まった型で受け取る
  const out: Record<string, unknown> = {};
  for (const k of TRANSFER_FIELDS) {
    const v = json.s?.[k];
    if (v === undefined) continue;
    if (['string', 'number', 'boolean'].includes(typeof v)) out[k] = v;
  }
  return out as TransferSettings;
}

export const transferUrl = (code: string, base: string) => `${base.replace(/#.*$/, '')}#/import/${code}`;

/** 貼り付けられたリンク、またはコードそのものからコードを取り出す */
export function extractCode(input: string): string {
  const t = input.trim();
  const m = t.match(/#\/import\/([A-Za-z0-9_-]+)/);
  return m ? m[1] : t;
}

/** 受け取る設定の一覧(画面に出す用。秘密の値は出さない) */
export function describeTransfer(s: TransferSettings): string[] {
  const out: string[] = [];
  const engine = { openai: 'OpenAI', soniox: 'Soniox', webspeech: '端末の音声認識' } as Record<string, string>;
  const e = s.engine ?? DEFAULT_SETTINGS.engine;
  out.push(`文字起こし: ${engine[e] ?? e}`);
  if (s.openaiKey) out.push('OpenAI の API キー');
  if (s.sonioxKey) out.push('Soniox の API キー');
  if (s.notionRelayUrl) out.push(`Notion の中継: ${s.notionRelayUrl}`);
  if (s.notionRelaySecret) out.push('中継の合言葉');
  if (s.glossary) out.push('用語集');
  out.push('そのほかの細かな設定');
  return out;
}
