import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertCircle, Check } from 'lucide-react';
import { TopAppBar } from '@/components/top-app-bar';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
    toast.success('設定を受け取りました', { description: '入力元(マイク)と表示の設定は、この端末のものをそのまま使います。' });
    leaveTo('/settings');
  };

  return (
    <div className="min-h-dvh">
      <TopAppBar title="設定を受け取る" onBack={() => leaveTo('/')} />
      <main className="mx-auto grid max-w-[720px] gap-4 px-4 pb-16">
        {state.kind === 'loading' && <p className="px-1 text-muted-foreground" role="status">コードを読んでいます…</p>}

        {state.kind === 'error' && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><AlertCircle className="size-5 text-destructive" aria-hidden />受け取れませんでした</CardTitle>
              <CardDescription role="alert">{state.message}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Button onClick={() => leaveTo('/settings')}>設定を開く</Button>
              <Button variant="text" onClick={() => leaveTo('/')}>閉じる</Button>
            </CardContent>
          </Card>
        )}

        {state.kind === 'ready' && (
          <Card>
            <CardHeader>
              <CardTitle>この端末に設定を取り込みますか?</CardTitle>
              <CardDescription>元の端末の次の設定で、この端末の設定を上書きします。</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-5">
              <ul className="grid gap-2">
                {describeTransfer(state.data).map((t) => (
                  <li key={t} className="flex items-start gap-3 text-base"><Check className="mt-1 size-4 shrink-0 text-primary" aria-hidden />{t}</li>
                ))}
              </ul>
              <p className="text-sm text-muted-foreground">入力元(マイク)・文字の大きさ・テーマは移しません。この端末に合わせて設定画面で選んでください。</p>
              {recording && <p className="text-sm text-destructive" role="alert">録音中は取り込めません。録音を止めてからもう一度開いてください。</p>}
              <div className="flex flex-wrap gap-2">
                <Button onClick={apply} disabled={recording}>取り込む</Button>
                <Button variant="text" onClick={() => leaveTo('/')}>やめる</Button>
              </div>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
