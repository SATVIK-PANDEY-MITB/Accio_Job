import { Check, ChevronDown, CircleAlert, Loader2, X } from 'lucide-react';
import type { CheckView, Journey, TraceEntry } from '../../../shared/types.ts';
import { cn, plural } from '../lib/format.ts';

/** The search as a sieve: every bar is as wide as the share of dishes still in it. The numbers come from the server's own filtering. */
export function Sieve({ journey: j, className }: { journey: Journey; className?: string }) {
  const rows = [{ key: 'start', label: `Dishes in ${plural(j.restaurants - j.closedRestaurants, 'open kitchen')} in ${j.city}`, removed: 0, left: j.dishes }, ...j.steps];
  // Square root keeps the last few dishes visible next to several hundred.
  const width = (n: number) => (j.dishes && n ? Math.max(3, Math.sqrt(n / j.dishes) * 100) : 0);
  return (
    <figure className={className}>
      <ol className="grid gap-1.5">
        {rows.map((r, i) => (
          <li key={r.key} className="grid animate-rise grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_2.75rem] items-center gap-3 text-sm sm:text-[0.95rem]" style={{ animationDelay: `${i * 70}ms` }}>
            <span className="leading-snug">{r.label}{r.removed > 0 && <span className="block text-sm text-soft">{r.removed} left out</span>}</span>
            <span className="flex h-7 justify-center" aria-hidden><span className={cn('h-full rounded-full transition-[width] duration-700', i === rows.length - 1 ? 'bg-saffron' : 'bg-brass/45')} style={{ width: `${width(r.left)}%` }} /></span>
            <span className="figure text-right text-lg">{r.left}</span>
          </li>
        ))}
      </ol>
      {j.closedRestaurants > 0 && <figcaption className="mt-2 text-sm text-soft">{plural(j.closedRestaurants, 'closed kitchen')} not counted.</figcaption>}
    </figure>
  );
}

export function Checks({ checks, className }: { checks: CheckView[]; className?: string }) {
  return (
    <ul className={cn('grid gap-x-5 gap-y-2.5 sm:grid-cols-2', className)} aria-label="Checked before ordering">
      {checks.map((c) => (
        <li key={c.key} className="flex gap-2 text-sm leading-snug">
          {c.status === 'pass' ? <Check className="mt-0.5 size-4 shrink-0 text-leaf" aria-label="Passed" /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-ember" aria-label="Needs attention" />}
          <span><span className="font-semibold">{c.label}</span><span className="block text-soft">{c.detail}</span></span>
        </li>
      ))}
    </ul>
  );
}

const DOES: Record<string, string> = { search_dishes: 'Searched dishes', search_restaurants: 'Searched kitchens', get_menu: 'Read a menu', add_to_cart: 'Added to your plate', update_cart_item: 'Changed a quantity', set_cart: 'Set your plate', clear_cart: 'Emptied your plate', view_cart: 'Looked at your plate', explore_meal: 'Worked out other versions', preview_order: 'Checked the order', place_order: 'Placed the order', track_order: 'Checked on the order', cancel_order: 'Cancelled the order', get_recommendations: 'Looked up your favourites' };

/**
 * "How Genie found this". Everything here was recorded while the request ran: the tool calls, how long each took,
 * what it returned, and how many dishes each rule left out. It never shows the model's private reasoning.
 */
export function FoundPanel({ trace, pending }: { trace: TraceEntry[]; pending?: boolean }) {
  if (!trace.length) return null;
  const running = trace.find((t) => t.status === 'running');
  const total = trace.reduce((s, t) => s + t.durationMs, 0);
  const journey = trace.findLast((t) => t.journey)?.journey;
  const checks = trace.findLast((t) => t.checks)?.checks;
  const head = running ? DOES[running.tool] ?? running.tool : 'How Genie found this';
  const line = running ? 'working' : [journey && `${journey.matches} of ${journey.dishes} dishes matched`, plural(trace.length, 'tool call'), `${total} ms`].filter(Boolean).join(', ');
  return (
    <details className="group mb-4 rounded-2xl border border-line bg-paper/60 open:bg-paper">
      <summary className="flex min-h-11 flex-wrap items-center gap-x-3 px-4 py-2">
        {running || pending ? <Loader2 className="size-4 animate-spin text-saffron-deep" aria-hidden /> : <svg viewBox="0 0 20 20" className="size-4" aria-hidden><path d="M2 3h16M4.500 8h11M7 13h6M9 18h2" stroke="var(--color-saffron-deep)" strokeWidth="2.400" strokeLinecap="round" /></svg>}
        <span className="font-semibold">{head}</span><span className="min-w-0 text-sm text-soft">{line}</span>
        <ChevronDown className="ml-auto size-4 shrink-0 transition group-open:rotate-180" aria-hidden />
      </summary>
      <div className="grid gap-6 border-t border-line p-4">
        {journey && <Sieve journey={journey} />}
        {checks && <div><h4 className="mb-2 font-semibold">Checked before you were asked</h4><Checks checks={checks} /></div>}
        <div>
          <h4 className="mb-2 font-semibold">Tool calls over MCP</h4>
          <ol className="grid gap-2">
            {trace.map((t) => (
              <li key={t.id}>
                <details className="rounded-xl bg-sand/70">
                  <summary className="grid min-h-11 grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-2 px-3 py-1.5 text-sm">
                    {t.status === 'running' ? <Loader2 className="size-4 animate-spin" aria-label="Running" /> : t.status === 'ok' ? <Check className="size-4 text-leaf" aria-label="Succeeded" /> : <X className="size-4 text-chilli" aria-label="Refused" />}
                    <span className="min-w-0"><code className="font-semibold">{t.tool}</code>{t.summary && <span className="block break-words text-soft">{t.summary}</span>}</span>
                    <span className="text-soft tabular-nums">{t.durationMs} ms</span>
                  </summary>
                  <pre tabIndex={0} aria-label={`What ${t.tool} was asked`} className="overflow-x-auto border-t border-line px-3 py-2 text-xs">{JSON.stringify(t.input, null, 1)}</pre>
                </details>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </details>
  );
}
