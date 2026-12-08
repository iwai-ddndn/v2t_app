import { secretInputProps } from '@/lib/secret-input';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { AlertCircle, Check, ChevronRight, Download, ExternalLink, Eye, EyeOff, FlaskConical, Loader2, LogOut, Monitor, Moon, Sun, Trash2 } from 'lucide-react';
import { TopAppBar } from '@/components/top-app-bar';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EngineOptions } from '@/components/engine-options';
import { MicTest } from '@/components/mic-test';
import { MODELS } from '@/lib/engines/openai';
import { canCapturePcAudio, type InputSource } from '@/lib/audio';
import { toPlainText } from '@/lib/format';
import { useSettings, type Theme } from '@/store/settings';
import { useSessions } from '@/store/sessions';
import { useRecorder } from '@/store/recorder';
import { back, navigate } from '@/hooks/use-route';
import { downloadText } from '@/lib/share';
import { cn } from '@/lib/utils';
import { checkRelay } from '@/lib/minutes';
import { verifyOpenAiKey, verifyRelaySecret, type Verdict } from '@/lib/verify';
import { TransferSection } from '@/components/transfer-section';

export function SettingsScreen() {
  const s = useSettings();
  const recording = useRecorder((r) => r.state === 'recording' || r.state === 'starting');
  const pcOk = canCapturePcAudio();

  return (
    <div className="min-h-dvh">
      <TopAppBar title="設定" onBack={() => back('/')} />
      <main className="mx-auto grid max-w-[720px] gap-4 px-4 pt-2 pb-16 duration-300 ease-(--ease-out-expo) animate-in fade-in slide-in-from-right-4">
        <Section title="文字起こし" description={recording ? '録音中は変更できません' : undefined}>
          <EngineOptions value={s.engine} onChange={(v) => s.set({ engine: v })} disabled={recording} />
          {s.engine === 'openai' && (
            <Field label="OpenAI のモデル" htmlFor="model">
              <Select value={s.openaiModel} onValueChange={(v) => s.set({ openaiModel: v })} disabled={recording}>
                <SelectTrigger id="model"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(MODELS).map(([id, m]) => (
                    <SelectItem key={id} value={id}>
                      {m.name}<span className="text-muted-foreground tabular-nums">1時間 約{Math.round(m.costPerMin * 60 * s.yenPerUsd)}円</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {MODELS[s.openaiModel] && <p className="text-xs text-muted-foreground tabular-nums">${MODELS[s.openaiModel].costPerMin}/分・{MODELS[s.openaiModel].note}</p>}
            </Field>
          )}
          <Field label="用語・固有名詞" htmlFor="glossary" hint={s.engine === 'webspeech' ? '端末の音声認識では使われません' : undefined}>
            <Textarea id="glossary" rows={3} value={s.glossary} placeholder="例: 岩井、DDN、四半期レビュー、KPI" onChange={(e) => s.set({ glossary: e.target.value })} />
          </Field>
        </Section>

        <Section title="音声の取り込み" description={s.engine === 'webspeech' ? '端末の音声認識はマイクのみ' : undefined}>
          <RadioGroup value={s.inputSource} onValueChange={(v) => s.set({ inputSource: v as InputSource })} disabled={recording || s.engine === 'webspeech'} aria-label="音源" className="gap-0">
            {([
              ['mic', 'マイク(加工なし)', 'スピーカーの会議・会議室。おすすめ'],
              ['mic-voice', 'マイク(ノイズ抑制あり)', '自分の声が中心で、周りがうるさいとき'],
              ['pc', 'この PC の音声を直接', 'PC の Chrome / Edge。最も正確', !pcOk],
              ['pc+mic', 'PC の音声 + マイク', '自分の声も一緒に記録', !pcOk],
            ] as [InputSource, string, string, boolean?][]).map(([v, t, d, disabled]) => (
              <label key={v} htmlFor={`src-${v}`} className={cn('-mx-2 flex cursor-pointer gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-accent/50', disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent')}>
                <RadioGroupItem id={`src-${v}`} value={v} disabled={disabled} className="mt-0.5" />
                <span className="grid gap-0.5">
                  <span>{t}</span>
                  <span className="text-sm text-muted-foreground">{disabled ? 'PC のブラウザでのみ使えます' : d}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
          <SwitchRow id="normalize" label="小さい声を自動で大きくする" checked={s.normalize} onChange={(v) => s.set({ normalize: v })} />
          {!recording && s.engine !== 'webspeech' && <MicTest source={s.inputSource} />}
        </Section>

        <Section title="API キー" description="この端末にだけ保存し、各社の API に直接送ります">
          <SecretField id="openai-key" label="OpenAI" value={s.openaiKey} onChange={(v) => s.set({ openaiKey: v.trim() })} placeholder="sk-..."
            verify={(v) => verifyOpenAiKey(v, s.openaiBaseUrl)}
            help={<ExtLink href="https://platform.openai.com/api-keys">キーを発行</ExtLink>} />
          <SecretField id="soniox-key" label="Soniox" value={s.sonioxKey} onChange={(v) => s.set({ sonioxKey: v.trim() })}
            verify={async () => ({ status: 'ok', message: '保存しました(キーは使うときに確かめます)' })}
            help={<ExtLink href="https://soniox.com">アカウントを作る</ExtLink>} />
        </Section>

        <MinutesSection />

        <Section title="表示">
          <Field label={`文字の大きさ ${s.fontSize}px`} htmlFor="font" className="tabular-nums">
            <Slider id="font" min={14} max={28} step={1} value={[s.fontSize]} onValueChange={([v]) => s.set({ fontSize: v })} aria-label="文字の大きさ" />
            <p className="rounded-md bg-muted px-3 py-2 leading-relaxed transition-[font-size] duration-150" style={{ fontSize: s.fontSize }}>来週までに見積もりを出します。</p>
          </Field>
          <Field label="テーマ">
            <ToggleGroup type="single" variant="outline" value={s.theme} onValueChange={(v) => v && s.set({ theme: v as Theme })} aria-label="テーマ" className="w-full">
              <ToggleGroupItem value="system" className="flex-1"><Monitor />自動</ToggleGroupItem>
              <ToggleGroupItem value="light" className="flex-1"><Sun />ライト</ToggleGroupItem>
              <ToggleGroupItem value="dark" className="flex-1"><Moon />ダーク</ToggleGroupItem>
            </ToggleGroup>
          </Field>
        </Section>

        <TransferSection />

        <Advanced />

        <DataSection />

        <button type="button" onClick={() => navigate('/lab')} className="flex items-center gap-3 rounded-xl border bg-card px-6 py-4 text-left shadow-sm transition-colors outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <FlaskConical className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="grid flex-1 gap-0.5">
            <span className="font-medium">ラボ: 方式の比較検証</span>
            <span className="text-sm text-muted-foreground">精度・速度・費用を比べる</span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </button>
      </main>
    </div>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="grid gap-5">{children}</CardContent>
    </Card>
  );
}

function MinutesSection() {
  const s = useSettings();
  const [checking, setChecking] = useState(false);
  const onCheck = async () => {
    setChecking(true);
    try { toast.success(`つながりました: 書き込み先「${await checkRelay(s)}」`); }
    catch (e) { toast.error('つながりませんでした', { description: e instanceof Error ? e.message : String(e) }); }
    finally { setChecking(false); }
  };
  return (
    <Section title="終了後のまとめと Notion 連携">
      <SwitchRow id="ai-minutes" label="AI でタイトル・要点・ToDo をまとめる"
        hint={s.openaiKey ? '1回 0.1〜1 円ほど。タイトルが空欄なら AI が付けます' : 'OpenAI の API キーが必要です'}
        checked={s.aiMinutes} onChange={(v) => s.set({ aiMinutes: v })} />
      <Separator />
      <Field label="中継の URL" htmlFor="relay-url">
        <Input id="relay-url" type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://v2t-notion.<名前>.workers.dev"
          value={s.notionRelayUrl} onChange={(e) => s.set({ notionRelayUrl: e.target.value.trim() })} />
      </Field>
      <SecretField id="relay-secret" label="合言葉" value={s.notionRelaySecret} onChange={(v) => s.set({ notionRelaySecret: v.trim() })}
        verify={(v) => verifyRelaySecret(s.notionRelayUrl, v)}
        hint="中継の RELAY_SECRET と同じ値" />
      <SwitchRow id="notion-auto" label="終了したら自動で Notion に送る" hint="オフのときは履歴の「︙ → Notion に送る」から"
        checked={s.notionAuto} onChange={(v) => s.set({ notionAuto: v })} />
      <div><Button variant="outline" disabled={checking || !s.notionRelayUrl || !s.notionRelaySecret} onClick={onCheck}>{checking && <Loader2 className="animate-spin" />}{checking ? '確認しています…' : '接続を確認'}</Button></div>
    </Section>
  );
}

function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="inline-flex h-8 items-center gap-1 text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground" href={href} target="_blank" rel="noreferrer">
      {children}<ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

function Field({ label, htmlFor, hint, className, children }: { label: string; htmlFor?: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn('grid gap-2', className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function SwitchRow({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-4">
      <label htmlFor={id} className="grid flex-1 cursor-pointer gap-0.5">
        <span>{label}</span>
        {hint && <span className="text-sm text-muted-foreground">{hint}</span>}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function SecretField({ id, label, value, onChange, placeholder, help, hint, verify }: {
  id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string; help?: ReactNode; hint?: string;
  /** 指定すると、入力しただけでは保存せず「保存する」で確かめてから保存する */
  verify?: (v: string) => Promise<Verdict>;
}) {
  const [show, setShow] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<Verdict | null>(null);
  // QR の取り込みなどで保存済みの値が変わったら、入力欄もそれに合わせる
  useEffect(() => { setDraft((d) => (d.trim() === value ? d : value)); }, [value]);
  const dirty = !!verify && draft.trim() !== value;

  const save = async () => {
    if (!verify) return;
    const v = draft.trim();
    setSaving(true); setResult(null);
    try {
      const r = await verify(v);
      if (r.status !== 'invalid') onChange(v);
      setResult(r);
      if (r.status === 'ok') toast.success(`${label}を保存しました`, { description: r.message });
    } finally { setSaving(false); }
  };

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <Label htmlFor={id}>{label}</Label>
        {value ? <Badge variant="secondary">設定済み</Badge> : <Badge variant="outline">未設定</Badge>}
        <span className="flex-1" />
        <span className="text-sm">{help}</span>
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (dirty && !saving) void save(); }}>
        <div className="relative flex-1">
          <Input id={id} {...secretInputProps(show)} value={verify ? draft : value} placeholder={placeholder}
            onChange={(e) => { if (verify) { setDraft(e.target.value); setResult(null); } else onChange(e.target.value); }} className="pr-10"
            aria-describedby={result ? `${id}-result` : undefined} aria-invalid={result?.status === 'invalid' || undefined} />
          <Button type="button" variant="ghost" size="icon-sm" className="absolute top-1/2 right-0.5 -translate-y-1/2 text-muted-foreground" aria-label={show ? 'キーを隠す' : 'キーを表示'} onClick={() => setShow(!show)}>
            {show ? <EyeOff /> : <Eye />}
          </Button>
        </div>
        {verify && <Button type="submit" variant={dirty ? 'default' : 'outline'} disabled={!dirty || saving}>{saving && <Loader2 className="animate-spin" />}{saving ? '確認中…' : '保存する'}</Button>}
      </form>
      {verify && dirty && !saving && !result && <p className="text-xs text-muted-foreground">未保存</p>}
      {result && (
        <p id={`${id}-result`} role="status" className={cn('flex items-start gap-1.5 text-sm duration-200 animate-in fade-in slide-in-from-top-1', result.status === 'ok' ? 'text-foreground' : result.status === 'invalid' ? 'text-destructive' : 'text-muted-foreground')}>
          {result.status === 'ok' ? <Check className="mt-0.5 size-4 shrink-0" aria-hidden /> : <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />}
          {result.message}
        </p>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Advanced() {
  const s = useSettings();
  const num = (k: 'chunkMin' | 'chunkMax' | 'ringMinutes' | 'yenPerUsd', min: number, max: number) => (
    <Input type="number" inputMode="numeric" min={min} max={max} value={s[k]} onChange={(e) => {
      const v = Number(e.target.value); if (Number.isFinite(v)) s.set({ [k]: Math.min(max, Math.max(min, v)) });
    }} />
  );
  return (
    <Card className="py-0">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-4 rounded-xl px-6 py-5 transition-colors outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <span className="grid flex-1 gap-1.5">
            <span className="leading-none font-semibold">詳細設定</span>
            <span className="text-sm text-muted-foreground">区切り・要約モデル・話者分離など</span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground transition-transform duration-200 ease-(--ease-out-expo) group-open:rotate-90" aria-hidden />
        </summary>
        <div className="grid gap-5 px-6 pb-6">
          <div className="grid grid-cols-2 gap-3">
            <Field label="区切り 最短(秒)">{num('chunkMin', 3, 30)}</Field>
            <Field label="区切り 最長(秒)">{num('chunkMax', 5, 60)}</Field>
          </div>
          <p className="-mt-3 text-xs text-muted-foreground">OpenAI に送る単位。短いほど速く、長いほど高精度</p>
          <Field label="要約のモデル" htmlFor="sum-model"><Input id="sum-model" value={s.summaryModel} onChange={(e) => s.set({ summaryModel: e.target.value.trim() })} /></Field>
          <Field label="Soniox のモデル" htmlFor="sx-model"><Input id="sx-model" value={s.sonioxModel} onChange={(e) => s.set({ sonioxModel: e.target.value.trim() })} /></Field>
          <SwitchRow id="diarize" label="話者を分ける(Soniox)" checked={s.diarize} onChange={(v) => s.set({ diarize: v })} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="聞き直し用の音声(分)">{num('ringMinutes', 1, 30)}</Field>
            <Field label="為替(円/ドル)">{num('yenPerUsd', 50, 400)}</Field>
          </div>
          <Field label="API Base URL(プロキシを使う場合のみ)" htmlFor="base"><Input id="base" value={s.openaiBaseUrl} placeholder="https://api.openai.com/v1" onChange={(e) => s.set({ openaiBaseUrl: e.target.value.trim() })} /></Field>
        </div>
      </details>
    </Card>
  );
}

function DataSection() {
  const current = useSessions((s) => s.current);
  const [confirm, setConfirm] = useState(false);
  return (
    <Section title="データとプライバシー" description="記録・設定・キーはこの端末にだけ保存。音声は選んだ文字起こしサービスにだけ送られます">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={!current.segments.length} onClick={() => downloadText(`会議メモ_${current.createdAt.slice(0, 10)}.txt`, toPlainText(current.segments, true))}>
          <Download />今の記録を書き出す
        </Button>
        <Button variant="outline" onClick={() => {
          localStorage.removeItem('v2t.gateKey'); sessionStorage.removeItem('v2t.gateKey');
          toast('この端末のログインを解除しました'); setTimeout(() => location.reload(), 600);
        }}>
          <LogOut />この端末からログアウト
        </Button>
      </div>
      <Separator />
      <Button variant="ghost" className="justify-self-start text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setConfirm(true)}><Trash2 />すべての記録と設定を削除</Button>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>すべて削除しますか?</DialogTitle>
            <DialogDescription>記録・履歴・API キー・設定がこの端末から消えます。元に戻せません。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>キャンセル</Button>
            <Button variant="destructive" onClick={() => {
              Object.keys(localStorage).filter((k) => k.startsWith('v2t.') && k !== 'v2t.gateKey').forEach((k) => localStorage.removeItem(k));
              location.hash = '/'; location.reload();
            }}>削除する</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}
