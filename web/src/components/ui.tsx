import * as RadixDialog from '@radix-ui/react-dialog';
import { CircleCheck, Loader2, Minus, Moon, Plus, RotateCw, Sun, SunMoon, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { VegType } from '../../../shared/types.ts';
import type { ApiError } from '../lib/api.ts';
import { cn, inr } from '../lib/format.ts';
import { photoFile, photoFor } from '../lib/photos.ts';
import { useStore, type Theme } from '../lib/store.tsx';
import { Genie, type Mood } from './Genie.tsx';

const TONES = {
  primary: 'bg-saffron text-char hover:bg-saffron-deep', dark: 'bg-ink text-paper hover:bg-ink/85', outline: 'border border-line bg-paper hover:border-ink/40',
  ghost: 'hover:bg-sand', danger: 'border border-chilli/30 bg-paper text-chilli hover:bg-chilli-pale',
};
export const buttonClass = (tone: keyof typeof TONES = 'primary', size: 'md' | 'sm' = 'md') =>
  cn('inline-flex items-center justify-center gap-2 rounded-xl font-semibold whitespace-nowrap transition active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50', size === 'md' ? 'min-h-12 px-5' : 'min-h-10 px-3.5 text-sm', TONES[tone]);

export function Button({ tone, size, busy, className, children, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof TONES; size?: 'md' | 'sm'; busy?: boolean }) {
  return <button type="button" className={cn(buttonClass(tone, size), className)} disabled={disabled || busy} aria-busy={busy} {...rest}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{children}</button>;
}
export function IconButton({ label, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" aria-label={label} title={label} className={cn('grid size-11 shrink-0 place-items-center rounded-xl transition hover:bg-sand disabled:opacity-40', className)} {...rest} />;
}

/** The dot-in-a-square mark used on Indian food packaging. */
export function DietMark({ type }: { type: VegType }) {
  const [label, colour] = { veg: ['Vegetarian', 'text-leaf'], egg: ['Contains egg', 'text-[#a56a00] dark:text-brass'], nonveg: ['Non-vegetarian', 'text-chilli'] }[type] as [string, string];
  return (
    <svg viewBox="0 0 16 16" role="img" aria-label={label} className={cn('size-4 shrink-0', colour)}>
      <title>{label}</title>
      <rect x="1" y="1" width="14" height="14" rx="2.500" fill="none" stroke="currentColor" strokeWidth="1.600" />
      {type === 'nonveg' ? <path d="M8 4l4.200 7.500H3.800z" fill="currentColor" /> : <circle cx="8" cy="8" r="3.500" fill="currentColor" />}
    </svg>
  );
}

/** `sizes` tells the browser how wide the photo is drawn, so phones and small bowls get the small file. */
export function DishPhoto({ name, src, className, sizes = '180px', eager }: { name: string; src?: string; className?: string; sizes?: string; eager?: boolean }) {
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const url = src ?? photoFor(name);
  if (!url || failed) {
    return (
      <span className={cn('grid place-items-center overflow-hidden bg-peach text-ember', className)} role="img" aria-label={name}>
        <svg viewBox="0 0 64 64" className="w-1/2 max-w-20" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M8 32h48c0 12-9 21-24 21S8 44 8 32zM22 57h20M23 24c-4-5 4-7 0-13M33 24c-4-5 4-7 0-13M43 24c-4-5 4-7 0-13" /></svg>
      </span>
    );
  }
  return <img src={photoFile(url, 360)} srcSet={`${photoFile(url, 360)} 360w, ${photoFile(url, 900)} 900w`} sizes={sizes} alt={name} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : undefined} decoding="async" ref={(el) => { if (el?.complete && el.naturalWidth) setReady(true); }} onLoad={() => setReady(true)} onError={() => setFailed(true)} className={cn('bg-sand object-cover transition-[filter,opacity] duration-500', !ready && 'opacity-60 blur-md', className)} />;
}

export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('animate-shimmer rounded-xl bg-sand', className)} />;
export const SkeletonRows = ({ rows = 4, className = 'h-24' }: { rows?: number; className?: string }) => <div className="grid gap-3" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={className} />)}</div>;

export function Empty({ title, children, action, mood = 'idle' }: { title: string; children?: ReactNode; action?: ReactNode; mood?: Mood }) {
  return (
    <div className="grid justify-items-center gap-2 px-4 py-14 text-center">
      <Genie mood={mood} decorative className="mb-3 w-36" />
      <h2 className="text-3xl">{title}</h2>
      {children && <p className="max-w-sm text-soft">{children}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
export function Failed({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-chilli-pale p-4 text-chilli">
      <TriangleAlert className="size-5 shrink-0" aria-hidden /><p className="min-w-0 flex-1 font-medium">{error.message}</p>
      {onRetry && <Button tone="outline" size="sm" onClick={onRetry}><RotateCw className="size-4" aria-hidden />Try again</Button>}
    </div>
  );
}

export function Stepper({ quantity, onChange, busy, name }: { quantity: number; onChange: (q: number) => void; busy?: boolean; name: string }) {
  const side = 'grid size-9 place-items-center rounded-full transition hover:bg-peach disabled:opacity-40';
  return (
    <div className="inline-flex items-center rounded-full border border-line bg-paper" role="group" aria-label={`Quantity of ${name}`}>
      <button type="button" className={side} disabled={busy} onClick={() => onChange(quantity - 1)} aria-label={quantity === 1 ? `Remove ${name}` : `One less ${name}`}><Minus className="size-4" aria-hidden /></button>
      <span className="min-w-6 text-center font-semibold tabular-nums" aria-live="polite">{quantity}</span>
      <button type="button" className={side} disabled={busy || quantity >= 50} onClick={() => onChange(quantity + 1)} aria-label={`One more ${name}`}><Plus className="size-4" aria-hidden /></button>
    </div>
  );
}

export function Dialog({ open, onClose, title, description, children, side, wide }: { open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; side?: 'right' | 'left'; wide?: boolean }) {
  // On phones a centred dialog is a bottom sheet, within reach of the thumb.
  const place = side ? cn('inset-y-0 w-[min(27rem,100vw)] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]', side === 'right' ? 'right-0' : 'left-0')
    : cn('inset-x-0 bottom-0 max-h-[92dvh] rounded-t-3xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:inset-auto sm:top-1/2 sm:left-1/2 sm:max-h-[90dvh] sm:-translate-1/2 sm:rounded-3xl sm:p-7', wide ? 'sm:w-[min(58rem,calc(100vw-3rem))]' : 'sm:w-[min(31rem,calc(100vw-2rem))]');
  return (
    <RadixDialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-night/60 data-[state=open]:animate-[rise_0.2s_ease-out]" />
        <RadixDialog.Content aria-describedby={undefined} className={cn('fixed z-50 flex flex-col overflow-y-auto bg-ivory shadow-float focus:outline-none', !side && 'max-sm:animate-rise', place)}>
          <div className="mb-4 flex items-start justify-between gap-4">
            <div><RadixDialog.Title className="text-3xl leading-none">{title}</RadixDialog.Title>{description && <p className="mt-1 text-soft">{description}</p>}</div>
            <RadixDialog.Close asChild><IconButton label="Close" className="-mt-1 -mr-2"><X className="size-5" aria-hidden /></IconButton></RadixDialog.Close>
          </div>
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useStore();
  return (
    <div aria-live="polite" className="print:hidden pointer-events-none fixed inset-x-4 top-[max(1rem,env(safe-area-inset-top))] z-60 grid justify-items-center gap-2">
      {toasts.map((t) => (
        <div key={t.id} role={t.tone === 'error' ? 'alert' : undefined} className="pointer-events-auto flex max-w-md animate-rise items-center gap-3 rounded-xl bg-night py-1.5 pr-1.5 pl-4 text-cream ring-1 ring-cream/15 shadow-lift">
          {t.tone === 'error' ? <TriangleAlert className="size-5 shrink-0 text-saffron" aria-hidden /> : <CircleCheck className="size-5 shrink-0 text-saffron" aria-hidden />}
          <span className="py-1.5">{t.message}</span>
          {t.action && <button type="button" className="min-h-9 rounded-lg px-2.5 font-semibold text-saffron hover:bg-white/10" onClick={() => { dismiss(t.id); t.action!.run(); }}>{t.action.label}</button>}
          <IconButton label="Dismiss" className="size-9 hover:bg-white/10" onClick={() => dismiss(t.id)}><X className="size-4" aria-hidden /></IconButton>
        </div>
      ))}
    </div>
  );
}

export function Chip({ active, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return <button type="button" aria-pressed={active} className={cn('min-h-10 shrink-0 rounded-full border px-4 text-sm font-medium transition', active ? 'border-ink bg-ink text-paper' : 'border-line bg-paper hover:border-ink/40', className)} {...rest} />;
}

/** Counts from the old amount to the new one, so a change in the total is seen and not only read. */
export function Money({ paise, className }: { paise: number; className?: string }) {
  const [shown, setShown] = useState(paise);
  const from = useRef(paise);
  useEffect(() => {
    if (from.current === paise) return;
    const start = from.current;
    from.current = paise;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(paise); return; }
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - began) / 450);
      setShown(Math.round((start + (paise - start) * (1 - (1 - t) ** 3)) / 100) * 100);
      if (t < 1) frame = requestAnimationFrame(step); else setShown(paise);
    });
    return () => cancelAnimationFrame(frame);
  }, [paise]);
  return <span className={cn('figure', className)}>{inr(shown)}</span>;
}

/** A signed difference in words and colour: less money and less time are good, a higher rating is good. */
export function Delta({ value, unit, goodWhen, className }: { value: number; unit: 'money' | 'min' | 'star' | 'spice'; goodWhen: 'lower' | 'higher' | 'neither'; className?: string }) {
  const n = Math.abs(value);
  const text = value === 0 ? `same ${{ money: 'price', min: 'time', star: 'rating', spice: 'heat' }[unit]}` : unit === 'money' ? `${inr(n)} ${value < 0 ? 'less' : 'more'}` : unit === 'min' ? `${n} min ${value < 0 ? 'sooner' : 'later'}` : unit === 'star' ? `${n.toFixed(1)} ${value > 0 ? 'higher' : 'lower'}` : value > 0 ? 'hotter' : 'milder';
  const good = value !== 0 && goodWhen !== 'neither' && (value < 0) === (goodWhen === 'lower');
  return <span className={cn('text-sm font-semibold whitespace-nowrap', value === 0 || goodWhen === 'neither' ? 'text-soft' : good ? 'text-leaf' : 'text-ember', className)}>{text}</span>;
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return <div role="group" aria-label={label} className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full border border-line bg-paper p-1 scrollbar-none">{options.map(([v, text]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)} className={cn('min-h-9 shrink-0 rounded-full px-3.5 text-sm font-semibold transition', v === value ? 'bg-ink text-paper' : 'hover:bg-sand')}>{text}</button>)}</div>;
}

export function ThemeButton({ className }: { className?: string }) {
  const { theme, setTheme } = useStore();
  const next: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };
  const Icon = { system: SunMoon, light: Sun, dark: Moon }[theme];
  const label = { system: 'Colours follow your device', light: 'Light colours', dark: 'Dark colours' };
  return <IconButton label={`${label[theme]}. Switch to ${{ system: 'device setting', light: 'light', dark: 'dark' }[next[theme]]}`} className={className} onClick={() => setTheme(next[theme])}><Icon className="size-5" aria-hidden /></IconButton>;
}
