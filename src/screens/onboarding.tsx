import { secretInputProps } from '@/lib/secret-input';
import { useState, type ReactNode } from 'react';
import { ArrowLeft, Check, ExternalLink, Info, MonitorSpeaker, Rewind, ShieldCheck, Smartphone, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { EngineOptions } from '@/components/engine-options';
import { MicTest } from '@/components/mic-test';
import { canCapturePcAudio, type InputSource } from '@/lib/audio';
import { useSettings } from '@/store/settings';
import { cn } from '@/lib/utils';

const STEPS = ['ようこそ', '方式', 'API キー', '音声'] as const;

/** 初回セットアップ(4 ステップ)。会議の前に一度だけ済ませる */
export function Onboarding() {
  const s = useSettings();
  const [step, setStep] = useState(0);
  const finish = () => s.set({ onboarded: true });
  const needsKey = s.engine === 'openai' ? !s.openaiKey : s.engine === 'soniox' ? !s.sonioxKey : false;
  const last = step === STEPS.length - 1;

  return (
    <div className="flex h-dvh flex-col">
      <header className="pt-safe">
        <div className="flex h-16 items-center gap-1 px-1">
          {step > 0
            ? <Button variant="ghost" size="icon-lg" aria-label="戻る" onClick={() => setStep(step - 1)}><ArrowLeft /></Button>
            : <span className="w-3" />}
          <div className="flex flex-1 gap-1.5" role="progressbar" aria-label="セットアップの進み具合" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step + 1}>
            {STEPS.map((_, i) => <span key={i} className={cn('h-1 flex-1 rounded-full transition-colors duration-300 ease-(--ease-out-expo)', i <= step ? 'bg-primary' : 'bg-muted')} />)}
          </div>
          <Button variant="ghost" className="text-muted-foreground" onClick={finish}>スキップ</Button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[560px] flex-1 overflow-y-auto px-6 pb-6">
        {step === 0 && (
          <Step title="会議の「今なんて?」に、すぐ追いつく">
            <ul className="grid gap-4">
              <Feature icon={<Sparkles />} title="リアルタイムで文字に" body="スマホを置くだけ。PC の音声も直接取り込めます" />
              <Feature icon={<Rewind />} title="「追いつく」で直前を確認" body="30 秒〜5 分前の発言・AI 要約・音声" />
              <Feature icon={<ShieldCheck />} title="記録は端末の中だけ" body="音声は選んだ文字起こしサービスにだけ送られます" />
            </ul>
          </Step>
        )}
        {step === 1 && (
          <Step title="文字起こしの方式" lead="あとで設定から変えられます">
            <EngineOptions value={s.engine} onChange={(v) => s.set({ engine: v })} />
          </Step>
        )}
        {step === 2 && (
          <Step title="API キーの設定" lead={s.engine === 'webspeech' ? '端末の音声認識はキー不要です' : 'キーはこの端末にだけ保存されます'}>
            {s.engine === 'openai' && (
              <div className="grid gap-4">
                <ol className="grid list-decimal gap-2 pl-5 text-sm text-muted-foreground marker:text-foreground marker:tabular-nums">
                  <li><a className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4" href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">platform.openai.com/api-keys<ExternalLink className="size-3.5" /></a> を開き、ChatGPT と同じアカウントでログイン</li>
                  <li>「Create new secret key」→ 表示された <code className="rounded-sm bg-muted px-1">sk-…</code> をコピー</li>
                  <li>下に貼り付け</li>
                </ol>
                <div className="grid gap-2">
                  <Label htmlFor="ob-openai">OpenAI の API キー</Label>
                  <Input id="ob-openai" {...secretInputProps()} placeholder="sk-..." value={s.openaiKey} onChange={(e) => s.set({ openaiKey: e.target.value.trim() })} />
                </div>
                <Alert><Info /><AlertDescription>ChatGPT Pro の API クレジット(ChatGPT の設定 → Billing で申請)の範囲なら実質無料</AlertDescription></Alert>
              </div>
            )}
            {s.engine === 'soniox' && (
              <div className="grid gap-2">
                <Label htmlFor="ob-soniox">Soniox の API キー</Label>
                <Input id="ob-soniox" {...secretInputProps()} value={s.sonioxKey} onChange={(e) => s.set({ sonioxKey: e.target.value.trim() })} />
                <p className="text-sm text-muted-foreground"><a className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4" href="https://soniox.com" target="_blank" rel="noreferrer">soniox.com<ExternalLink className="size-3.5" /></a> の Console で発行</p>
              </div>
            )}
          </Step>
        )}
        {step === 3 && (
          <Step title="音声の取り込み">
            <RadioGroup value={s.inputSource.startsWith('pc') ? 'pc' : 'mic'} onValueChange={(v) => s.set({ inputSource: v as InputSource })} className="gap-3" aria-label="音源">
              <SourceOption value="mic" icon={<Smartphone />} title="この端末のマイク" body="PC のスピーカーから 30cm 以内に置く。対面の会議も" selected={!s.inputSource.startsWith('pc')} />
              <SourceOption value="pc" icon={<MonitorSpeaker />} title="PC の音声を直接" body="この PC の Chrome / Edge で。最も正確" selected={s.inputSource.startsWith('pc')} disabled={!canCapturePcAudio() || s.engine === 'webspeech'} />
            </RadioGroup>
            {s.engine !== 'webspeech' && <MicTest source={s.inputSource} />}
          </Step>
        )}
      </main>

      <footer className="pb-safe mx-auto flex w-full max-w-[560px] flex-col gap-2 px-6 pt-2">
        {step === 2 && needsKey && <p className="text-center text-xs text-muted-foreground">キーはあとで設定できます</p>}
        <Button size="lg" onClick={() => (last ? finish() : setStep(step + 1))}>
          {last ? <><Check />はじめる</> : step === 0 ? 'セットアップを始める' : '次へ'}
        </Button>
      </footer>
    </div>
  );
}

function Step({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  return (
    <section className="grid gap-6 pt-6 duration-300 ease-(--ease-out-expo) animate-in fade-in slide-in-from-right-4">
      <div className="grid gap-2">
        <h1 className="text-2xl leading-8 font-semibold tracking-tight text-balance">{title}</h1>
        {lead && <p className="text-muted-foreground">{lead}</p>}
      </div>
      {children}
    </section>
  );
}

function Feature({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  return (
    <li className="flex gap-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-md border text-foreground [&_svg]:size-5">{icon}</span>
      <span className="grid content-center gap-0.5"><span className="font-medium">{title}</span><span className="text-sm text-muted-foreground">{body}</span></span>
    </li>
  );
}

function SourceOption({ value, icon, title, body, selected, disabled }: { value: string; icon: ReactNode; title: string; body: string; selected: boolean; disabled?: boolean }) {
  return (
    <label htmlFor={`ob-src-${value}`} className={cn('flex cursor-pointer gap-3 rounded-lg border p-4 transition-colors duration-150 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50', selected ? 'border-foreground bg-accent/60' : 'border-border hover:bg-accent/40', disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent')}>
      <RadioGroupItem id={`ob-src-${value}`} value={value} disabled={disabled} className="mt-0.5" />
      <span className="text-foreground [&_svg]:size-5 [&_svg]:mt-px">{icon}</span>
      <span className="grid gap-0.5"><span className="font-medium">{title}</span><span className="text-sm text-muted-foreground">{disabled ? 'PC の Chrome / Edge + OpenAI か Soniox で使えます' : body}</span></span>
    </label>
  );
}
