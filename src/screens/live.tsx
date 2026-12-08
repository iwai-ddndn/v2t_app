import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  ChevronDown, FileAudio, Flag, History, Mic, MonitorSpeaker, Pause, Play, Settings, Square, Check, Rewind, X, CircleAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { TopAppBar } from '@/components/top-app-bar';
import { useFilePicker } from '@/components/file-picker';
import { useFileJob } from '@/store/file-jobs';
import { LevelMeter } from '@/components/level-meter';
import { TranscriptView, type TranscriptHandle } from '@/components/transcript-view';
import { CatchUpSheet } from '@/components/catch-up-sheet';
import { EngineOptions, ENGINE_META } from '@/components/engine-options';
import { fmtDate, fmtTime, fmtYen } from '@/lib/format';
import { MODELS } from '@/lib/engines/openai';
import { endSession, nowElapsed, useRecorder } from '@/store/recorder';
import { finalizeSession } from '@/store/finalize';
import { relayReady } from '@/lib/minutes';
import { autoTitle, sessionUsd, useSessions } from '@/store/sessions';
import { useSettings } from '@/store/settings';
import { navigate } from '@/hooks/use-route';
import { cn } from '@/lib/utils';

/** 録音/一時停止ボタン: 画面で唯一の塗りつぶし(primary)要素 */
const RECORD_BUTTON = 'h-14 min-w-40 rounded-full px-7 text-base shadow-sm has-[>svg]:px-7 active:scale-[0.97] transition-[background-color,transform] duration-150 ease-(--ease-out-expo)';

export function LiveScreen() {
  const current = useSessions((s) => s.current);
  const rec = useRecorder();
  const settings = useSettings();
  const list = useRef<TranscriptHandle>(null);
  const [catchUp, setCatchUp] = useState(false);
  const [engineSheet, setEngineSheet] = useState(false);
  const [endDialog, setEndDialog] = useState(false);

  const recording = rec.state === 'recording';
  const busy = rec.state === 'starting' || rec.state === 'stopping';
  const paused = rec.state === 'paused' || (rec.state === 'idle' && current.durationSec > 0);
  const usd = sessionUsd(current) + rec.liveUsd;

  const engineLabel = (() => {
    const m = ENGINE_META.find((e) => e.id === settings.engine)!;
    return settings.engine === 'openai' ? `${m.name} · ${MODELS[settings.openaiModel]?.name ?? settings.openaiModel}` : settings.engine === 'soniox' ? `${m.name} · ${settings.sonioxModel}` : m.name;
  })();
  const SourceIcon = settings.engine !== 'webspeech' && settings.inputSource.startsWith('pc') ? MonitorSpeaker : Mic;

  const onFlag = () => {
    const t = nowElapsed();
    const added = useSessions.getState().toggleFlag(t);
    toast(added ? `${fmtTime(t)} に印をつけました` : '印を外しました', { duration: 2000 });
  };

  // 選んだら、進み具合が見える履歴へ移る
  const picker = useFilePicker(() => navigate('/history'));
  const fileBusy = useFileJob((s) => Boolean(s.job));

  return (
    <div className="flex h-dvh flex-col">
      <TopAppBar
        title={
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold tracking-tight">{current.title || (current.segments.length || current.durationSec ? `${fmtDate(current.createdAt)} の記録` : '新しい記録')}</h1>
          </div>
        }
        actions={<>
          {picker.input}
          <Button variant="ghost" size="icon-lg" aria-label="録音ファイルを文字起こし" title="録音ファイルを文字起こし" disabled={fileBusy} onClick={picker.open}><FileAudio className="size-5" /></Button>
          <Button variant="ghost" size="icon-lg" aria-label="履歴" onClick={() => navigate('/history')}><History className="size-5" /></Button>
          <Button variant="ghost" size="icon-lg" aria-label="設定" onClick={() => navigate('/settings')}><Settings className="size-5" /></Button>
        </>}
      >
        {/* 状態の行: 方式チップ / 録音状態 / 費用 */}
        <div className="flex h-11 items-center gap-2 px-4">
          <button
            type="button"
            onClick={() => setEngineSheet(true)}
            className="flex h-8 min-w-0 items-center gap-1.5 rounded-full border border-border px-3 text-sm text-foreground transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
            aria-label={`文字起こし方式: ${engineLabel}`}
          >
            <SourceIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">{engineLabel}</span>
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
          <div className="flex-1" />
          <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground tabular-nums" title="この記録の推定 API 費用" aria-label={`推定費用 ${fmtYen(usd, settings.yenPerUsd)}`}>{fmtYen(usd, settings.yenPerUsd)}</span>
          <RecStatus state={rec.state} elapsed={rec.elapsed} hasContent={current.durationSec > 0} />
        </div>
        <div className="px-4 pb-1">
          <LevelMeter className={cn('transition-opacity duration-200', recording && settings.engine !== 'webspeech' ? 'opacity-100' : 'opacity-0')} />
        </div>
      </TopAppBar>

      <Notice />

      <TranscriptView
        ref={list}
        live={recording}
        segments={current.segments}
        flags={current.flags}
        interim={rec.interim}
        pending={rec.pending}
        empty={<EmptyState recording={recording || busy} />}
      />

      {/* 下部の操作: [追いつく] [録音/一時停止] [印 / 終了] */}
      <nav aria-label="操作" className="pb-safe shrink-0 border-t border-border bg-background">
        <div className="mx-auto grid h-24 max-w-[720px] grid-cols-[1fr_auto_1fr] items-center gap-2 px-4">
          <BarAction icon={<Rewind />} label="追いつく" onClick={() => setCatchUp(true)} disabled={current.segments.length === 0} />
          {recording || rec.state === 'stopping' ? (
            <Button size="lg" className={RECORD_BUTTON} onClick={() => rec.stop()} disabled={busy} aria-label="一時停止">
              <Pause className="size-5 fill-current" />一時停止
            </Button>
          ) : (
            <Button size="lg" className={RECORD_BUTTON} onClick={() => rec.start()} disabled={busy}
              aria-label={paused ? '再開' : '録音を開始'}>
              {paused ? <Play className="size-5 fill-current" /> : <span className="size-3.5 rounded-full bg-current" aria-hidden />}
              {rec.state === 'starting' ? '準備中…' : paused ? '再開' : '録音開始'}
            </Button>
          )}
          {recording
            ? <BarAction icon={<Flag />} label="印をつける" onClick={onFlag} />
            : paused
              ? <BarAction icon={<Square />} label="終了して保存" onClick={() => setEndDialog(true)} disabled={busy} />
              : <div />}
        </div>
      </nav>

      <CatchUpSheet open={catchUp} onOpenChange={setCatchUp} onShowInList={(from) => list.current?.focusFrom(from)} />
      <EngineSheet open={engineSheet} onOpenChange={setEngineSheet} locked={recording || busy} />
      <EndDialog open={endDialog} onOpenChange={setEndDialog} />
    </div>
  );
}

function RecStatus({ state, elapsed, hasContent }: { state: string; elapsed: number; hasContent: boolean }) {
  if (state === 'recording') {
    return (
      <span className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-foreground tabular-nums" role="status" aria-label={`録音中 ${fmtTime(elapsed)}`}>
        <span className="size-2 animate-pulse rounded-full bg-recording motion-reduce:animate-none" aria-hidden />REC {fmtTime(elapsed)}
      </span>
    );
  }
  if (state === 'paused' || (state === 'idle' && hasContent)) {
    return (
      <span className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap text-sm text-muted-foreground tabular-nums" role="status" aria-label={`一時停止中 ${fmtTime(elapsed)}`}>
        <Pause className="size-3.5 fill-current" aria-hidden />{fmtTime(elapsed)}
      </span>
    );
  }
  if (state === 'starting') return <span className="text-sm text-muted-foreground" role="status">準備中…</span>;
  return null;
}

/** 下部バーのアイコン+ラベル(48px 以上のタッチ領域) */
function BarAction({ icon, label, onClick, disabled }: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button" onClick={onClick} disabled={disabled}
      className="flex h-16 min-w-16 flex-col items-center justify-center gap-1 justify-self-center rounded-lg px-3 text-xs font-medium text-foreground transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-accent disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-5 [&_svg]:text-muted-foreground"
    >
      {icon}<span>{label}</span>
    </button>
  );
}

function EmptyState({ recording }: { recording: boolean }) {
  const source = useSettings((s) => s.inputSource);
  const engine = useSettings((s) => s.engine);
  if (recording) {
    return (
      <div className="mx-auto grid max-w-sm justify-items-center gap-1 pt-24 text-center">
        <p className="text-base font-medium">聞き取り中…</p>
        {engine === 'openai' && <p className="text-sm text-muted-foreground">表示まで 10〜20 秒ほどかかります</p>}
      </div>
    );
  }
  return (
    <div className="mx-auto grid max-w-xs justify-items-center gap-3 pt-24 text-center">
      <Mic className="size-6 text-muted-foreground" aria-hidden />
      <p className="text-sm text-muted-foreground">
        {source.startsWith('pc')
          ? '開始すると共有する画面を聞かれます。会議のタブを選び「音声を共有」をオンにしてください。'
          : 'スマホを PC のスピーカーの近く(30cm 以内)に置くと精度が上がります。'}
      </p>
    </div>
  );
}

function Notice() {
  const notice = useRecorder((s) => s.notice);
  const dismiss = useRecorder((s) => s.dismissNotice);
  if (!notice) return null;
  const content = notice.kind === 'quiet'
    ? { v: 'default' as const, t: '音がほとんど入っていません', d: 'スマホをスピーカーに近づけるか、PC の音量を上げてください。' }
    : notice.kind === 'share-ended'
      ? { v: 'destructive' as const, t: '音声の共有が終了しました', d: '一時停止してから、もう一度「再開」を押してください。' }
      : { v: 'destructive' as const, t: 'うまくいきませんでした', d: notice.message };
  return (
    <div className="mx-auto w-full max-w-[720px] px-4 pb-2 duration-200 ease-(--ease-out-expo) animate-in fade-in slide-in-from-top-1">
      <Alert variant={content.v} className="pr-12">
        <CircleAlert />
        <AlertTitle>{content.t}</AlertTitle>
        <AlertDescription>{content.d}</AlertDescription>
        <Button variant="ghost" size="icon-sm" className="absolute top-1.5 right-1.5 text-muted-foreground" aria-label="閉じる" onClick={dismiss}><X /></Button>
      </Alert>
    </div>
  );
}

function EngineSheet({ open, onOpenChange, locked }: { open: boolean; onOpenChange: (v: boolean) => void; locked: boolean }) {
  const engine = useSettings((s) => s.engine);
  const set = useSettings((s) => s.set);
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent aria-describedby="engine-desc">
        <DrawerHeader>
          <DrawerTitle>文字起こしの方式</DrawerTitle>
          <DrawerDescription id="engine-desc" className={locked ? undefined : 'sr-only'}>{locked ? '録音中は変更できません。一時停止してから変更してください。' : '会議の内容や費用に合わせて選べます。'}</DrawerDescription>
        </DrawerHeader>
        <div className="overflow-y-auto px-6 pb-2">
          <EngineOptions value={engine} onChange={(v) => set({ engine: v })} disabled={locked} />
        </div>
        <DrawerFooter>
          <Button variant="ghost" onClick={() => { onOpenChange(false); navigate('/settings'); }}>モデル・音源・キーの設定</Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}

function EndDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const current = useSessions((s) => s.current);
  const [title, setTitle] = useState('');
  const aiTitle = useSettings((s) => s.aiMinutes && Boolean(s.openaiKey));
  const notion = useSettings((s) => s.notionAuto && relayReady(s));
  // AI がタイトルを付けるときは空欄で始め、入力されたときだけそれを使う
  useEffect(() => { if (open) setTitle(current.title || (aiTitle ? '' : autoTitle(current))); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>記録を終了しますか?</DialogTitle>
          <DialogDescription>
            履歴に保存し、次の録音は新しい記録になります。
            {(aiTitle || notion) && <>保存後に{aiTitle && 'AI がタイトル・要点・ToDo をまとめ'}{aiTitle && notion && '、'}{notion && 'Notion の議事録に記録'}します。</>}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="end-title">タイトル</Label>
          <Input id="end-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus
            placeholder={aiTitle ? '空欄なら AI が内容から付けます' : autoTitle(current)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>キャンセル</Button>
          <Button onClick={() => {
            if (title.trim()) useSessions.getState().rename(current.id, title.trim());
            const ended = endSession({ keepEmptyTitle: aiTitle });
            onOpenChange(false);
            if (!ended) return;
            const open = { label: '開く', onClick: () => navigate(`/history/${ended.id}`) };
            if (!aiTitle && !notion) { toast('履歴に保存しました', { action: open }); return; }
            const id = toast.loading('履歴に保存しました。仕上げています…');
            void finalizeSession(ended.id).then((r) => {
              const done = [r.titled && `「${r.titled}」と名前を付けました`, r.notionUrl && 'Notion に記録しました'].filter(Boolean).join('。');
              if (r.errors.length) toast.error(`${done ? `${done}。` : ''}うまくいかなかった処理があります`, { id, description: r.errors.join(' / '), action: open });
              else toast.success(done || '履歴に保存しました', { id, action: open });
            });
          }}><Check />終了して保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
