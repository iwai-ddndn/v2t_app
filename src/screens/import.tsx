import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertCircle, Check } from 'lucide-react';
import { TopAppBar } from '@/components/top-app-bar';
import { Button } from '@/components/ui/button';
import { completeTransfer, describeTransfer, getGateKey, readTransferCode, type TransferSettings } from '@/lib/transfer';
import { useSettings } from '@/store/settings';
import { useRecorder } from '@/store/recorder';

/** コードの入った URL を履歴に残さないよう、今の項目を置き換えて移動する */
const leaveTo = (path: string) => location.replace(`${location.pathname}${location.search}#${path}`);

/** #/import/<コード> で開かれたときの「設定を受け取る」画面 */
export function ImportScreen({ code }: { code: string }) {
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; data: TransferSettings }>({ kind: 'loading' });
  const recording = useRecorder((r) => r.state === 'recording' || r.state === 'starting');

  useEffect(() => {
    const key = getGateKey();
    if (!key) { setState({ kind: 'error', message: 'このページは、開くパスワードで開いた公開版でだけ使えます。' }); return; }
    readTransferCode(code, key).then(
      (data) => setState({ kind: 'ready', data }),
      (e) => setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) }),
    );
  }, [code]);

  const apply = () => {
    if (state.kind !== 'ready') return;
    useSettings.getState().set({ ...completeTransfer(state.data), onboarded: true });
    toast.success('設定を受け取りました');
    leaveTo('/settings');
  };

  return (
    <div className="min-h-dvh">
      <TopAppBar title="設定を受け取る" onBack={() => leaveTo('/')} />
      <main className="mx-auto grid max-w-[720px] gap-6 px-4 pt-2 pb-16">
        {state.kind === 'loading' && <p className="text-muted-foreground" role="status">コードを読んでいます…</p>}

        {state.kind === 'error' && (
          <section className="grid gap-4 duration-200 ease-(--ease-out-expo) animate-in fade-in" aria-labelledby="import-error">
            <div className="grid gap-1">
              <h2 id="import-error" className="flex items-center gap-2 text-base font-semibold"><AlertCircle className="size-5 text-destructive" aria-hidden />受け取れませんでした</h2>
              <p className="text-sm text-muted-foreground" role="alert">{state.message}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => leaveTo('/settings')}>設定を開く</Button>
              <Button variant="ghost" onClick={() => leaveTo('/')}>閉じる</Button>
            </div>
          </section>
        )}

        {state.kind === 'ready' && (
          <section className="grid gap-5 duration-200 ease-(--ease-out-expo) animate-in fade-in" aria-labelledby="import-title">
            <div className="grid gap-1">
              <h2 id="import-title" className="text-base font-semibold">この端末に設定を取り込みますか?</h2>
              <p className="text-sm text-muted-foreground">次の設定を上書きします</p>
            </div>
            <ul className="divide-y divide-border border-y">
              {describeTransfer(state.data).map((t) => (
                <li key={t} className="flex items-start gap-3 py-2.5 text-base"><Check className="mt-1 size-4 shrink-0 text-foreground" aria-hidden />{t}</li>
              ))}
            </ul>
            <p className="text-sm text-muted-foreground">マイク・文字の大きさ・テーマは移しません</p>
            {recording && <p className="flex items-start gap-2 text-sm text-destructive" role="alert"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />録音中は取り込めません。録音を止めてからもう一度開いてください。</p>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={apply} disabled={recording}>取り込む</Button>
              <Button variant="ghost" onClick={() => leaveTo('/')}>やめる</Button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
