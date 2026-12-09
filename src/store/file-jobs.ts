// 録音ファイルの文字起こしの進み具合。画面を移っても続くよう、画面の外で持つ
import { create } from 'zustand';
import { toast } from 'sonner';
import { decodeAudioFile, splitSpeech, transcribePieces } from '@/lib/file-transcribe';
import { TARGET_RATE } from '@/lib/audio';
import { getSettings } from './settings';
import { newSession, segId, useSessions, type Session } from './sessions';
import { finalizeSession } from './finalize';
import { navigate } from '@/hooks/use-route';

export type FileJob =
  | { state: 'reading'; name: string }
  | { state: 'transcribing'; name: string; done: number; total: number; durationSec: number }
  | { state: 'finishing'; name: string };

interface FileJobStore {
  job: FileJob | null;
  start: (file: File) => Promise<void>;
  cancel: () => void;
}

let abort: AbortController | null = null;

export const useFileJob = create<FileJobStore>((set, get) => ({
  job: null,
  cancel: () => { abort?.abort(); },
  async start(file) {
    if (get().job) return;
    const settings = getSettings();
    if (!settings.openaiKey) {
      toast.error('OpenAI の API キーが必要です', { action: { label: '設定', onClick: () => navigate('/settings') } });
      return;
    }
    const name = file.name || '録音ファイル';
    abort = new AbortController();
    const { signal } = abort;
    set({ job: { state: 'reading', name } });
    try {
      const pcm = await decodeAudioFile(file);
      signal.throwIfAborted();
      const durationSec = pcm.length / TARGET_RATE;
      const pieces = splitSpeech(pcm, { minSec: Number(settings.chunkMin || 8), maxSec: Number(settings.chunkMax || 20) });
      if (!pieces.length) throw new Error('話し声が見つかりませんでした');
      set({ job: { state: 'transcribing', name, done: 0, total: pieces.length, durationSec } });
      const r = await transcribePieces(pieces, settings, {
        signal,
        onProgress: (done, total) => set({ job: { state: 'transcribing', name, done, total, durationSec } }),
      });
      if (!r.segments.length) throw new Error('文字にできる発言がありませんでした');
      // ファイルの更新日時はふつう録音を止めた時刻なので、長さの分さかのぼって開始時刻にする(カレンダーの照合に使う)
      const at = new Date((file.lastModified || Date.now()) - durationSec * 1000);
      const session: Session = {
        ...newSession(),
        createdAt: at.toISOString(),
        // タイトルは録音と同じく、AI のまとめか最初の発言から付ける
        title: '',
        segments: r.segments.map((s) => ({ ...s, id: segId() })),
        durationSec,
        usage: { [r.engineName]: { sec: r.usageSec, rate: r.rate } },
      };
      useSessions.getState().restore(session);
      set({ job: { state: 'finishing', name } });
      const fin = await finalizeSession(session.id);
      toast.success('文字起こしが終わりました', {
        description: fin.errors.length ? fin.errors.join('\n') : undefined,
        action: { label: '開く', onClick: () => navigate(`/history/${session.id}`) },
      });
    } catch (e) {
      if (signal.aborted) toast('文字起こしを中止しました');
      else toast.error('文字起こしできませんでした', { description: e instanceof Error ? e.message : String(e) });
    } finally {
      abort = null;
      set({ job: null });
    }
  },
}));
