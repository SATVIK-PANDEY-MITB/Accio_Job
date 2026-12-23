import { cn } from '../lib/format.ts';

/** The mark: a bowl whose steam curls into a twig. It is Genie at rest, reduced to two strokes. */
export function Mark({ className, animated }: { className?: string; animated?: boolean }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={cn('size-10 shrink-0', animated && 'group', className)}>
      <path d="M4 27.500h40c0 10.500-8.500 18-20 18S4 38 4 27.500z" className="fill-saffron" />
      <rect x="2" y="24.500" width="44" height="5.500" rx="2.750" className="fill-brass" />
      <path d="M24 23.500c-7-5 7-8.500 1-15" fill="none" stroke="currentColor" strokeWidth="3.400" strokeLinecap="round" pathLength="1" strokeDasharray="1" className={animated ? 'animate-[draw_1.1s_0.1s_ease-out_both]' : undefined} />
      <path d="M25.500 10c-.4-6 3.400-9.300 10.500-9 .3 6.500-3.900 9.800-10.500 9zM23.500 13.500c-5 1.300-8.900-.8-10.500-6 5.700-1.400 9.500.7 10.500 6z" className={cn('origin-[24px_12px] fill-leaf', animated && 'animate-[pop_0.5s_0.9s_both] [--from-y:6px]')} />
      <circle cx="17.500" cy="36" r="1.900" className="fill-char" /><circle cx="30.500" cy="36" r="1.900" className="fill-char" />
      <path d="M20.500 38.500c2 2 5 2 7 0" fill="none" className="stroke-char" strokeWidth="1.800" strokeLinecap="round" />
    </svg>
  );
}
export const Logo = ({ className, animated }: { className?: string; animated?: boolean }) => (
  <span className={cn('inline-flex items-center gap-2.5 font-display text-[1.6rem] leading-none font-extrabold tracking-[-0.03em] [font-stretch:80%]', className)}><Mark animated={animated} /><span className="pt-1 whitespace-nowrap">Twiggy Genie</span></span>
);
