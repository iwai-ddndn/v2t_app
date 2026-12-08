import { describe, expect, test } from 'vitest';
import { splitSpeech, transcribePieces } from '@/lib/file-transcribe';
import { TARGET_RATE } from '@/lib/audio';
import { DEFAULT_SETTINGS } from '@/store/settings';

/** 話している区間(音)と黙っている区間(無音)を秒で並べた音声を作る */
function speech(parts: [kind: 'talk' | 'quiet', sec: number][]): Int16Array {
  const total = parts.reduce((a, [, s]) => a + s, 0) * TARGET_RATE;
  const out = new Int16Array(total);
  let i = 0;
  for (const [kind, sec] of parts) {
    const n = sec * TARGET_RATE;
    for (let k = 0; k < n; k++, i++) out[i] = kind === 'talk' ? Math.round(Math.sin(k / 3) * 8000 * (0.6 + 0.4 * Math.sin(k / 900))) : 0;
  }
  return out;
}

describe('録音ファイルの文字起こし', () => {
  test('発話の切れ目で区切り、無音だけの区間は送らない', () => {
    const pcm = speech([['quiet', 3], ['talk', 10], ['quiet', 2], ['talk', 9], ['quiet', 30]]);
    const pieces = splitSpeech(pcm);
    expect(pieces.length).toBeGreaterThanOrEqual(2);
    for (const p of pieces) expect(p.pcm.length / TARGET_RATE).toBeLessThanOrEqual(21);
    // 区間の開始時刻は前から順に並ぶ
    expect(pieces.map((p) => p.startSec)).toEqual([...pieces.map((p) => p.startSec)].sort((a, b) => a - b));
  });

  test('長く話し続けても 20 秒前後で区切る', () => {
    const pieces = splitSpeech(speech([['talk', 65]]));
    expect(pieces.length).toBeGreaterThanOrEqual(3);
  });

  test('順番に送り、直前の書き起こしを次のプロンプトに渡す', async () => {
    const pieces = splitSpeech(speech([['talk', 10], ['quiet', 2], ['talk', 10], ['quiet', 2]]));
    const prompts: string[] = [];
    const progress: [number, number][] = [];
    let n = 0;
    const r = await transcribePieces(pieces, { ...DEFAULT_SETTINGS, openaiKey: 'test' }, {
      transcribe: async (_b, o) => { prompts.push(o.prompt || ''); return `発言${++n}です`; },
      onProgress: (d, t) => progress.push([d, t]),
    });
    expect(r.segments.map((s) => s.text)).toEqual(pieces.map((_, i) => `発言${i + 1}です`));
    expect(prompts[0]).toBe('');
    expect(prompts[1]).toBe('発言1です');
    expect(progress.at(-1)).toEqual([pieces.length, pieces.length]);
    expect(r.usageSec).toBeGreaterThan(0);
  });

  test('API キーが違えば途中でやめる', async () => {
    const pieces = splitSpeech(speech([['talk', 10], ['quiet', 2]]));
    await expect(transcribePieces(pieces, { ...DEFAULT_SETTINGS, openaiKey: 'bad' }, {
      transcribe: async () => { throw Object.assign(new Error('401'), { status: 401 }); },
    })).rejects.toThrow(/API キー/);
  });

  test('API キーがなければ始めない', async () => {
    await expect(transcribePieces([], { ...DEFAULT_SETTINGS, openaiKey: '' })).rejects.toThrow(/API キー/);
  });

  test('中止したら止まる', async () => {
    const pieces = splitSpeech(speech([['talk', 10], ['quiet', 2], ['talk', 10], ['quiet', 2]]));
    const ac = new AbortController();
    let calls = 0;
    await expect(transcribePieces(pieces, { ...DEFAULT_SETTINGS, openaiKey: 'k' }, {
      signal: ac.signal,
      transcribe: async () => { calls++; ac.abort(); return 'a'; },
    })).rejects.toThrow();
    expect(calls).toBe(1);
  });
});
