import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ChevronRight, Copy, Flag, MoreVertical, Pencil, Search, Share2, Trash2, X, FileText, Send, Sparkles, FileAudio, LoaderCircle } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { useFileJob, type FileJob } from '@/store/file-jobs';
import { TopAppBar } from '@/components/top-app-bar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { TranscriptView, type TranscriptHandle } from '@/components/transcript-view';
import { fmtDate, fmtDuration, fmtTime, fmtYen, toPlainText } from '@/lib/format';
import { shareText } from '@/lib/share';
import { autoTitle, sessionUsd, useSessions, type Session } from '@/store/sessions';
import { useSettings } from '@/store/settings';
import { back, navigate } from '@/hooks/use-route';
import { pushToNotion, summarizeSession } from '@/store/finalize';
import { relayReady } from '@/lib/minutes';

/** 録音ファイルを選ぶ。選んだらすぐ文字起こしを始める */
function useFilePicker() {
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
        if (f) void useFileJob.getState().start(f);
      }}
    />
  );
  return { input, open: () => ref.current?.click() };
}

/** 文字起こし中のファイル。一覧の先頭に、仕上がる記録の場所として出す */
function FileJobRow({ job }: { job: FileJob }) {
  const pct = job.state === 'transcribing' && job.total ? Math.round((job.done / job.total) * 100) : 0;
  const status = job.state === 'reading' ? 'ファイルを読み込んでいます'
    : job.state === 'finishing' ? 'まとめています'
    : `文字起こし中 ${pct}%(${fmtDuration(job.durationSec)})`;
  return (
    <li className="flex items-center gap-3 px-4 py-3 duration-200 animate-in fade-in" aria-live="polite">
      <div className="grid min-w-0 flex-1 gap-1.5">
        <span className="truncate text-base font-medium">{job.name}</span>
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground tabular-nums">
          <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />{status}
        </span>
        <Progress value={job.state === 'reading' ? 0 : job.state === 'finishing' ? 100 : pct} className="h-1" aria-label="文字起こしの進み具合" />
      </div>
      {job.state !== 'finishing' && (
        <Button variant="ghost" size="icon" aria-label="文字起こしを中止" onClick={() => useFileJob.getState().cancel()}><X /></Button>
      )}
    </li>
  );
}

export function HistoryScreen() {
  const history = useSessions((s) => s.history);
  const job = useFileJob((s) => s.job);
  const picker = useFilePicker();
  const [q, setQ] = useState('');
  const filtered = useMemo(() => {
    const k = q.trim().toLowerCase();
    if (!k) return history;
    return history.filter((h) => (h.title + ' ' + h.segments.map((s) => s.text).join(' ')).toLowerCase().includes(k));
  }, [history, q]);

  return (
    <div className="min-h-dvh">
      {picker.input}
      <TopAppBar
        title="履歴"
        onBack={() => back('/')}
        actions={<Button variant="ghost" size="icon-lg" aria-label="録音ファイルを文字起こし" title="録音ファイルを文字起こし" disabled={Boolean(job)} onClick={picker.open}><FileAudio className="size-5" /></Button>}
      >
        {history.length > 0 && (
          <div className="px-4 pb-3">
            <SearchField value={q} onChange={setQ} placeholder="記録を検索" />
          </div>
        )}
      </TopAppBar>
      <main className="mx-auto max-w-[720px] pb-16">
        {job && <ul><FileJobRow job={job} /></ul>}
        {history.length === 0 ? (
          !job && (
            <div className="grid justify-items-center gap-3 px-6 pt-24 text-center">
              <FileText className="size-8 text-muted-foreground" aria-hidden />
              <p className="text-muted-foreground">まだ保存された記録はありません</p>
              <Button variant="outline" className="mt-2" onClick={picker.open}><FileAudio />録音ファイルを文字起こし</Button>
            </div>
          )
        ) : filtered.length === 0 ? (
          <p className="px-6 pt-16 text-center text-muted-foreground">「{q}」を含む記録はありません</p>
        ) : (
          <ul className={cn('divide-y divide-border', job && 'border-t')}>
            {filtered.map((h) => (
              <li key={h.id}>
                <button type="button" onClick={() => navigate(`/history/${h.id}`)} className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors duration-150 hover:bg-accent focus-visible:bg-accent active:bg-accent">
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-base font-medium">{h.title || autoTitle(h)}</span>
                    <span className="flex items-center gap-1.5 text-sm text-muted-foreground tabular-nums">
                      <span>{fmtDate(h.createdAt)}</span>·<span>{fmtDuration(h.durationSec)}</span>
                      {h.flags.length > 0 && <span className="inline-flex items-center gap-0.5" aria-label={`印 ${h.flags.length}`}><Flag className="size-3.5" aria-hidden />{h.flags.length}</span>}
                    </span>
                    <span className="line-clamp-1 text-sm text-muted-foreground">{h.segments.at(-1)?.text}</span>
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}

export function HistoryDetailScreen({ id }: { id: string }) {
  const session = useSessions((s) => (s.current.id === id ? s.current : s.history.find((h) => h.id === id)));
  const yen = useSettings((s) => s.yenPerUsd);
  const canAi = useSettings((s) => Boolean(s.openaiKey));
  const canNotion = useSettings((s) => relayReady(s));
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [rename, setRename] = useState(false);
  const list = useRef<TranscriptHandle>(null);
  if (!session) {
    return (
      <div className="min-h-dvh">
        <TopAppBar title="記録" onBack={() => navigate('/history')} />
        <p className="px-6 pt-16 text-center text-muted-foreground">この記録は見つかりませんでした</p>
      </div>
    );
  }
  const title = session.title || autoTitle(session);
  const segs = q.trim() ? session.segments.filter((s) => s.text.toLowerCase().includes(q.trim().toLowerCase())) : session.segments;

  const onNotion = () => {
    const t = toast.loading('Notion に送っています…');
    pushToNotion(session.id)
      .then((url) => toast.success('Notion に記録しました', { id: t, action: { label: '開く', onClick: () => window.open(url, '_blank', 'noopener') } }))
      .catch((e) => toast.error('Notion に記録できませんでした', { id: t, description: e instanceof Error ? e.message : String(e) }));
  };
  const onSummarize = () => {
    const t = toast.loading('AI がまとめています…');
    summarizeSession(session.id, { force: true })
      .then(() => toast.success('まとめ直しました', { id: t }))
      .catch((e) => toast.error('まとめられませんでした', { id: t, description: e instanceof Error ? e.message : String(e) }));
  };

  const onDelete = () => {
    const removed: Session = session;
    useSessions.getState().remove(session.id);
    navigate('/history');
    toast('記録を削除しました', { action: { label: '元に戻す', onClick: () => useSessions.getState().restore(removed) } });
  };

  return (
    <div className="flex h-dvh flex-col">
      <TopAppBar
        onBack={() => back('/history')}
        title={
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1>
            <p className="truncate text-xs text-muted-foreground tabular-nums">
              {fmtDate(session.createdAt)} · {fmtDuration(session.durationSec)} · {fmtYen(sessionUsd(session), yen)}
              {session.notion?.status === 'sent' && session.notion.url && <> · <a className="text-foreground underline underline-offset-4" href={session.notion.url} target="_blank" rel="noreferrer">Notion に記録済み</a></>}
              {session.notion?.status === 'sending' && ' · Notion に送信中'}
              {session.notion?.status === 'failed' && <span className="text-destructive"> · Notion に未記録</span>}
            </p>
          </div>
        }
        actions={<>
          <Button variant="ghost" size="icon-lg" aria-label="記録内を検索" aria-pressed={searching} onClick={() => setSearching((v) => !v)}><Search className="size-5" /></Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-lg" className="-mr-1" aria-label="その他の操作"><MoreVertical className="size-5" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={async () => { const r = await shareText(title, toPlainText(session.segments, true)); if (r === 'downloaded') toast('テキストを保存しました'); }}><Share2 />書き出す・共有</DropdownMenuItem>
              <DropdownMenuItem onSelect={async () => { await navigator.clipboard.writeText(toPlainText(session.segments, true)); toast('全文をコピーしました'); }}><Copy />全文をコピー</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setRename(true)}><Pencil />名前を変更</DropdownMenuItem>
              {canAi && <DropdownMenuItem onSelect={onSummarize}><Sparkles />{session.minutes ? 'AI でまとめ直す' : 'AI でまとめる'}</DropdownMenuItem>}
              {canNotion && <DropdownMenuItem onSelect={onNotion}><Send />{session.notion?.status === 'sent' ? 'Notion にもう一度送る' : 'Notion に送る'}</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 />削除</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>}
      >
        {searching && (
          <div className="px-4 pb-3 duration-200 ease-(--ease-out-expo) animate-in fade-in slide-in-from-top-1"><SearchField value={q} onChange={setQ} placeholder="この記録内を検索" autoFocus onClose={() => { setQ(''); setSearching(false); }} /></div>
        )}
        {session.flags.length > 0 && !q && (
          <div className="flex gap-2 overflow-x-auto px-4 pb-3" role="group" aria-label="印">
            {session.flags.map((f) => (
              <Button key={f} variant="outline" size="sm" className="shrink-0 tabular-nums" aria-label={`印 ${fmtTime(f)} へ移動`} onClick={() => list.current?.focusTime(f)}>
                <Flag aria-hidden />{fmtTime(f)}
              </Button>
            ))}
          </div>
        )}
      </TopAppBar>
      <TranscriptView ref={list} segments={segs} flags={q ? [] : session.flags} query={q}
        empty={<p className="pt-16 text-center text-muted-foreground">{q ? `「${q}」は見つかりませんでした` : '発言がありません'}</p>} />
      <RenameDialog open={rename} onOpenChange={setRename} session={session} />
    </div>
  );
}

function SearchField({ value, onChange, placeholder, autoFocus, onClose }: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean; onClose?: () => void }) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input type="search" aria-label={placeholder} value={value} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="h-10 rounded-lg border-transparent bg-muted pr-10 pl-9 shadow-none dark:bg-muted [&::-webkit-search-cancel-button]:hidden" />
      {(value || onClose) && (
        <Button variant="ghost" size="icon-sm" className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground" aria-label={onClose ? '検索を閉じる' : '検索語を消す'} onClick={() => (onClose ? onClose() : onChange(''))}><X /></Button>
      )}
    </div>
  );
}

function RenameDialog({ open, onOpenChange, session }: { open: boolean; onOpenChange: (v: boolean) => void; session: Session }) {
  const [v, setV] = useState(session.title || autoTitle(session));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>名前を変更</DialogTitle></DialogHeader>
        <div className="grid gap-2"><Label htmlFor="rename">タイトル</Label><Input id="rename" value={v} onChange={(e) => setV(e.target.value)} autoFocus /></div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>キャンセル</Button>
          <Button onClick={() => { useSessions.getState().rename(session.id, v.trim()); onOpenChange(false); }}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
