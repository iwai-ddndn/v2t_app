// 録音ファイルを文字起こしする。ライブと同じく発話の切れ目で 8〜20 秒に区切り、1 本ずつ順番に OpenAI へ送る
import { Chunker, downsample, encodeWav, floatToInt16, normalizeGain, TARGET_RATE, type ChunkMeta } from './audio';
import { cleanup, DEFAULT_MODEL, MODELS, parseGlossary, transcribeWav, type TranscribeOptions } from './engines/openai';
import type { RawSegment, EngineSettings } from './engines/types';

/**
 * 音声・動画ファイルを 16kHz モノラルにする。
 * 16kHz の AudioContext でデコードして、長いファイルでも元の音質のまま全体をメモリに展開しないようにする
 */
export async function decodeAudioFile(file: Blob): Promise<Int16Array> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Ctx: typeof AudioContext = window.AudioContext || (window as any).webkitAudioContext;
  let ctx: AudioContext;
  try { ctx = new Ctx({ sampleRate: TARGET_RATE }); } catch { ctx = new Ctx(); }
  try {
    const ab = await file.arrayBuffer();
    const audio = await new Promise<AudioBuffer>((res, rej) => ctx.decodeAudioData(ab, res, rej));
    const n = audio.numberOfChannels;
    let mono = audio.getChannelData(0);
    if (n > 1) {
      const out = new Float32Array(mono.length);
      for (let c = 0; c < n; c++) { const ch = audio.getChannelData(c); for (let i = 0; i < ch.length; i++) out[i] += ch[i] / n; }
      mono = out;
    }
    return floatToInt16(downsample(mono, audio.sampleRate));
  } catch {
    throw new Error('このファイルは読み込めませんでした(音声または動画のファイルを選んでください)');
  } finally {
    ctx.close().catch(() => {});
  }
}

export interface Piece { pcm: Int16Array; startSec: number; meta: ChunkMeta }

/** 発話の切れ目で区切る。話していない区間は送らない */
export function splitSpeech(pcm: Int16Array, { minSec = 8, maxSec = 20 } = {}): Piece[] {
  const pieces: Piece[] = [];
  const chunker = new Chunker({ minSec, maxSec, onChunk: (p, startSec, meta) => pieces.push({ pcm: p, startSec, meta }) });
  const frame = TARGET_RATE / 10; // 0.1 秒ずつ
  for (let i = 0; i < pcm.length; i += frame) chunker.push(pcm.subarray(i, Math.min(pcm.length, i + frame)));
  chunker.flush();
  return pieces;
}

export interface FileTranscribeResult { segments: RawSegment[]; usageSec: number; engineName: string; rate: number }

export async function transcribePieces(
  pieces: Piece[],
  settings: EngineSettings,
  { onProgress, signal, transcribe = transcribeWav }: {
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
    transcribe?: (blob: Blob, o: TranscribeOptions) => Promise<string>;
  } = {},
): Promise<FileTranscribeResult> {
  if (!settings.openaiKey) throw new Error('OpenAI の API キーを設定してください');
  const model = settings.openaiModel || DEFAULT_MODEL;
  const lang = (settings.lang || 'ja-JP').slice(0, 2);
  const keywords = parseGlossary(settings.glossary);
  const segments: RawSegment[] = [];
  let context = '';
  let usageSec = 0;
  onProgress?.(0, pieces.length);
  for (const [i, { pcm, startSec, meta }] of pieces.entries()) {
    let text: string | null = null;
    for (let attempt = 0; attempt < 3 && text == null; attempt++) {
      signal?.throwIfAborted();
      try {
        const raw = await transcribe(encodeWav(settings.normalize === false ? pcm : normalizeGain(pcm)), {
          apiKey: settings.openaiKey, model, lang, prompt: context, keywords, baseUrl: settings.openaiBaseUrl, signal,
        });
        text = cleanup(raw, meta);
      } catch (err) {
        const e = err as Error & { status?: number };
        if (signal?.aborted) throw e;
        if (e.status === 401) throw new Error('API キーが正しくありません(設定を確認してください)');
        if (attempt === 2) text = '[⚠ この区間は文字起こし失敗]';
        else await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    usageSec += pcm.length / TARGET_RATE;
    if (text) { segments.push({ t: startSec, text }); if (!text.startsWith('[⚠')) context = (context + text).slice(-200); }
    onProgress?.(i + 1, pieces.length);
  }
  return { segments, usageSec, engineName: `OpenAI · ${MODELS[model]?.name || model}`, rate: MODELS[model]?.costPerMin ?? 0.006 };
}
