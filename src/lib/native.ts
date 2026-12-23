// iPhone アプリ(ios/)の中で開かれたときに、録音と文字起こしをアプリ側に任せるための橋渡し。
// アプリ側で録音すると、画面を消しても・他のアプリに切り替えても録音が続く。
import type { Engine, EngineCallbacks, EngineId, EngineSettings } from './engines/types';
import { MODELS, DEFAULT_MODEL } from './engines/openai';

export type NativeEvent =
  | { type: 'segment'; t: number; text: string; speaker?: string | number }
  | { type: 'interim'; text: string }
  | { type: 'status'; text: string }
  | { type: 'level'; db: number; speech: boolean };

interface Handler { postMessage(msg: unknown): Promise<unknown> }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const handler = (): Handler | undefined => (globalThis as any).webkit?.messageHandlers?.v2t;

/** iPhone アプリの中で開かれているか */
export const isNativeApp = () => !!handler();
/** アプリ側で録音できる方式か(端末の音声認識は Web 側のまま) */
export const nativeSupports = (id: EngineId) => isNativeApp() && (id === 'openai' || id === 'soniox');

export function call<T = unknown>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const h = handler();
  if (!h) return Promise.reject(new Error('アプリの外では使えません'));
  return h.postMessage({ cmd, ...args }) as Promise<T>;
}

// アプリからのイベントの受け口。購読者がいないときは false を返し、アプリ側にためておいてもらう
type Listener = (e: NativeEvent) => void;
let listener: Listener | null = null;
export function listen(fn: Listener | null) { listener = fn; }
if (typeof window !== 'undefined') {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).__v2tNative = (events: NativeEvent[]) => {
    if (!listener) return false;
    for (const e of events) listener(e);
    return true;
  };
}

export interface NativeEngineOptions extends EngineSettings { engine: EngineId; ringMinutes: number }

/** アプリ側で録音・文字起こしするエンジン。onSegment などはアプリから届いたイベントで呼ぶ */
export function create(settings: NativeEngineOptions, cb: EngineCallbacks): Engine {
  const soniox = settings.engine === 'soniox';
  const model = settings.openaiModel || DEFAULT_MODEL;
  const info = soniox
    ? { id: 'soniox' as const, name: `Soniox · ${settings.sonioxModel || 'stt-rt-v5'}`, costPerMin: 0.12 / 60, needsMic: false }
    : { id: 'openai' as const, name: `OpenAI · ${MODELS[model]?.name || model}`, costPerMin: MODELS[model]?.costPerMin ?? 0.006, needsMic: false };
  return {
    info,
    async start() {
      if (soniox ? !settings.sonioxKey : !settings.openaiKey) throw new Error(`${soniox ? 'Soniox' : 'OpenAI'} APIキーを設定してください`);
      await call('start', {
        engine: settings.engine, lang: settings.lang, offset: cb.offset, ringMinutes: settings.ringMinutes,
        openaiKey: settings.openaiKey, openaiModel: model, openaiBaseUrl: settings.openaiBaseUrl, chunkMin: Number(settings.chunkMin || 8), chunkMax: Number(settings.chunkMax || 20),
        sonioxKey: settings.sonioxKey, sonioxModel: settings.sonioxModel, diarize: !!settings.diarize,
        glossary: settings.glossary, normalize: settings.normalize !== false,
      });
    },
    feed() { /* 音声はアプリ側で取り込む */ },
    async stop() {
      const r = await call<{ usageSec: number }>('stop');
      cb.onUsage(r?.usageSec || 0);
    },
  };
}

/** アプリ側にたまっている直近 sec 秒の音声(16kHz Int16) */
export async function recentPcm(sec: number): Promise<Int16Array> {
  const b64 = await call<string>('pcm', { sec });
  const bin = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer, 0, bytes.length >> 1);
}
export const ringSeconds = () => call<{ sec: number }>('ring').then((r) => r?.sec || 0).catch(() => 0);
