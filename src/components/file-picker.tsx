import { useRef } from 'react';
import { useFileJob } from '@/store/file-jobs';

/** 録音ファイルを選ぶ。選んだらすぐ文字起こしを始める */
export function useFilePicker(onPicked?: () => void) {
  const ref = useRef<HTMLInputElement>(null);
  const input = (
    <input
      ref={ref}
      type="file"
      accept="audio/*,video/*,.m4a,.mp3,.wav,.webm,.ogg,.aac,.mp4,.mov"
      className="hidden"
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        void useFileJob.getState().start(f);
        onPicked?.();
      }}
    />
  );
  return { input, open: () => ref.current?.click() };
}
