import type { SVGProps } from 'react';
import { cn } from '../lib/format.ts';

/** Loose ingredients, drawn for this app. Decorative only. */
export function Ingredient({ kind, className, ...rest }: SVGProps<SVGSVGElement> & { kind: 'chilli' | 'lemon' | 'leaf' | 'anise' | 'peppercorn' | 'onion' }) {
  const body = {
    chilli: <><path d="M18 14c14 2 28 16 28 40-10-3-26-14-30-32z" fill="#d3341f" /><path d="M24 22c8 6 14 14 17 24" stroke="#ff8d70" strokeWidth="2.500" fill="none" strokeLinecap="round" /><path d="M20 20c-6 0-9-3-9-9 6-1 11 2 11 7M12 11C10 6 12 3 16 2" stroke="#2f7a42" strokeWidth="4" fill="none" strokeLinecap="round" /></>,
    lemon: <><circle cx="32" cy="32" r="25" fill="#f2b92e" /><circle cx="32" cy="32" r="20" fill="#fff3c4" /><g fill="#f7cf55">{[0, 60, 120, 180, 240, 300].map((a) => <path key={a} d="M32 29l7-13a16 16 0 0 0-14 0z" transform={`rotate(${a} 32 32)`} />)}</g></>,
    leaf: <><path d="M8 56C6 30 22 8 56 8c2 32-18 50-48 48z" fill="#3f9a56" /><path d="M8 56C20 42 32 30 48 16M24 40l-3-14M34 31l-2-13M26 38l14 2M36 29l13 1" stroke="#1f6a3b" strokeWidth="2.500" fill="none" strokeLinecap="round" /></>,
    anise: <g>{[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <g key={a} transform={`rotate(${a} 32 32)`}><path d="M32 32c-6-8-6-18 0-28 6 10 6 20 0 28z" fill="#8a4a22" /><ellipse cx="32" cy="16" rx="1.800" ry="4" fill="#f0c48c" /></g>)}<circle cx="32" cy="32" r="4" fill="#5e2f14" /></g>,
    peppercorn: <><circle cx="24" cy="30" r="9" fill="#4a2a1c" /><circle cx="42" cy="22" r="7" fill="#6b3a23" /><circle cx="40" cy="44" r="8" fill="#3a1f14" /></>,
    onion: <><circle cx="32" cy="32" r="25" fill="none" stroke="#a8436b" strokeWidth="5" /><circle cx="32" cy="32" r="17" fill="none" stroke="#cf7f9f" strokeWidth="4" /><circle cx="32" cy="32" r="9" fill="none" stroke="#e8b3c6" strokeWidth="4" /></>,
  }[kind];
  return <svg viewBox="0 0 64 64" aria-hidden className={cn('w-12', className)} {...rest}>{body}</svg>;
}

/** Spice shown as chillies: filled up to the level, outlined after it. */
export function Heat({ level, className }: { level: number; className?: string }) {
  return (
    <span className={cn('inline-flex items-center', className)} title={`Spice ${level} of 5`}>
      <span className="sr-only">Spice {level} of 5</span>
      {level === 0 ? <span className="text-soft" aria-hidden>No heat</span> : Array.from({ length: level }, (_, i) => (
        <svg key={i} viewBox="0 0 12 16" aria-hidden className="-mr-0.5 h-3.5 w-2.5"><path d="M4 4c4 0 6 4 6 10C5 13 1.500 9 2 5c.2-.8 1-1 2-1z" className="fill-chilli" /><path d="M3 4C2.500 2 3.500 1 5 .8" stroke="var(--color-leaf)" strokeWidth="1.600" fill="none" strokeLinecap="round" /></svg>
      ))}
    </span>
  );
}
