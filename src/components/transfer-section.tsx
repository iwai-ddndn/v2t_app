import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Copy, QrCode } from 'lucide-react';
import { renderSVG } from 'uqr';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { TRANSFER_TTL_MS, extractCode, getGateKey, makeTransferCode, pickTransferable, transferUrl } from '@/lib/transfer';
import { getSettings } from '@/store/settings';
import { navigate } from '@/hooks/use-route';

/** QR に入れる URL の上限(これを超えると読み取りにくくなるので用語集を外す) */
const MAX_URL = 1800;

export function TransferSection() {
  const gateKey = getGateKey();
  const [open, setOpen] = useState(false);
  const [paste, setPaste] = useState('');

  return (
    <Card>
      <CardHeader>
        <CardTitle>他の端末へ設定を移す</CardTitle>
        <CardDescription>API キー・中継の合言葉などを、iPhone や iPad に入れ直さずに移せます。設定はどのサーバーも通りません。</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid gap-2">
          <div><Button variant="outline" disabled={!gateKey} onClick={() => setOpen(true)}><QrCode />QR コードを表示</Button></div>
          <p className="text-xs text-muted-foreground">
            {gateKey ? '移したい端末のカメラで読み取ります。マイクや表示の設定は移しません。' : '開くパスワードで開いた公開版でだけ使えます。'}
          </p>
        </div>
        <Separator />
        <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); const c = extractCode(paste); if (c) navigate(`/import/${c}`); }}>
          <Label htmlFor="transfer-paste">受け取る(リンクを貼り付け)</Label>
          <div className="flex gap-2">
            <Input id="transfer-paste" autoComplete="off" spellCheck={false} placeholder="https://…#/import/…" value={paste} onChange={(e) => setPaste(e.target.value)} />
            <Button type="submit" variant="tonal" disabled={!paste.trim()}>受け取る</Button>
          </div>
          <p className="text-xs text-muted-foreground">ホーム画面に追加したアプリでは、カメラで読み取ると別のブラウザで開いてしまいます。元の端末で「リンクをコピー」して、ここに貼り付けてください。</p>
        </form>
      </CardContent>
      {gateKey && <QrDialog open={open} onOpenChange={setOpen} gateKey={gateKey} />}
    </Card>
  );
}

function QrDialog({ open, onOpenChange, gateKey }: { open: boolean; onOpenChange: (v: boolean) => void; gateKey: string }) {
  const [made, setMade] = useState<{ url: string; until: number; withoutGlossary: boolean } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) { setMade(null); setError(''); return; }
    let alive = true;
    (async () => {
      const s = getSettings();
      const base = `${location.origin}${location.pathname}`;
      const t = Date.now();
      let url = transferUrl(await makeTransferCode(pickTransferable(s), gateKey, t), base);
      let withoutGlossary = false;
      if (url.length > MAX_URL && s.glossary) {
        url = transferUrl(await makeTransferCode(pickTransferable(s, { withGlossary: false }), gateKey, t), base);
        withoutGlossary = true;
      }
      if (alive) setMade({ url, until: t + TRANSFER_TTL_MS, withoutGlossary });
    })().catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => { alive = false; clearInterval(timer); };
  }, [open, gateKey]);

  // QR は読み取りやすいよう、テーマに関係なく白地に黒で描く
  const svg = useMemo(() => (made ? renderSVG(made.url, { ecc: 'L', border: 2 }) : ''), [made]);
  const left = made ? Math.max(0, made.until - now) : TRANSFER_TTL_MS;
  const expired = !!made && left === 0;
  const mmss = `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`;

  const copy = async () => {
    if (!made) return;
    try { await navigator.clipboard.writeText(made.url); toast.success('リンクをコピーしました', { description: '移したい端末の設定 →「受け取る」に貼り付けます。' }); }
    catch { toast.error('コピーできませんでした'); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>移したい端末で読み取る</DialogTitle>
          <DialogDescription>iPhone・iPad のカメラを向けると、会議メモが開いて設定を取り込めます。API キーと合言葉が入っているので、人に見せないでください。</DialogDescription>
        </DialogHeader>
        <div className="grid justify-items-center gap-3">
          {error ? <p className="text-sm text-destructive" role="alert">QR コードを作れませんでした: {error}</p>
            : !made ? <div className="aspect-square w-full max-w-[280px] animate-pulse rounded-md bg-muted" role="status" aria-label="QR コードを作っています" />
            : expired ? <p className="py-10 text-center text-sm text-muted-foreground" role="status">有効期限が切れました。閉じてもう一度表示してください。</p>
            : <div className="w-full max-w-[280px] rounded-md bg-white p-2 [&_svg]:h-auto [&_svg]:w-full" role="img" aria-label="設定を移すための QR コード" dangerouslySetInnerHTML={{ __html: svg }} />}
          {made && !expired && <p className="text-sm text-muted-foreground tabular-nums" aria-live="off">あと {mmss} で無効になります</p>}
          {made?.withoutGlossary && <p className="text-xs text-muted-foreground">用語集は長いため入れていません。必要なら手で入れてください。</p>}
          <p className="text-xs text-muted-foreground">受け取る端末も、同じ版のアプリを開いている必要があります。うまくいかないときは両方の端末でページを再読み込みしてください。</p>
        </div>
        <DialogFooter>
          <Button variant="text" disabled={!made || expired} onClick={copy}><Copy />リンクをコピー</Button>
          <Button variant="text" onClick={() => onOpenChange(false)}>閉じる</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
