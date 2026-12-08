import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** 画面上部のバー(高さ 56px)。右側にゴーストのアイコンボタンを並べる */
export function TopAppBar({ title, onBack, actions, className, children }: {
  title?: ReactNode; onBack?: () => void; actions?: ReactNode; className?: string; children?: ReactNode;
}) {
  return (
    <header className={cn('pt-safe sticky top-0 z-20 bg-background', className)}>
      <div className="flex h-14 items-center gap-1 px-2">
        {onBack && (
          <Button variant="ghost" size="icon-lg" aria-label="戻る" onClick={onBack}><ArrowLeft className="size-5" /></Button>
        )}
        <div className={cn('min-w-0 flex-1', !onBack && 'pl-2')}>
          {typeof title === 'string' ? <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1> : title}
        </div>
        {actions}
      </div>
      {children}
    </header>
  );
}
