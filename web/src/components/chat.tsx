import { ChevronDown, Clock, Copy, Lock, MapPin, Mic, Pencil, RotateCw, SendHorizontal, Square, Volume2, VolumeX } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { ChatLimits, OrderConstraints, StoredCard } from '../../../shared/types.ts';
import type { ChatMessage } from '../lib/chat.ts';
import { allergenLabel, cn, DIET_LABEL, inr } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { canSpeak, useMicLevel, useSpeechInput, type VoiceLang } from '../lib/voice.ts';
import { clock, useCountdown, useMyCart } from './cart.tsx';
import { DishCard } from './dishes.tsx';
import { Checks, FoundPanel } from './found.tsx';
import { Genie, type Mood } from './Genie.tsx';
import { OrderCard } from './orders.tsx';
import { Button, DietMark, IconButton } from './ui.tsx';
import { WhatIfCard } from './whatif.tsx';

const bold = (s: string): ReactNode[] => s.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));
/** Renders the small part of Markdown that Genie uses: paragraphs, bold and lists. Text only, never HTML. */
export function RichText({ text }: { text: string }) {
  return text.trim().split(/\n{2,}/).map((block, i) => {
    const lines = block.split('\n');
    const lead = lines.filter((l) => !/^\s*[-*•] /.test(l));
    const items = lines.filter((l) => /^\s*[-*•] /.test(l));
    return <div key={i} className="not-first:mt-3">{lead.length > 0 && <p className="whitespace-pre-wrap">{bold(lead.join('\n'))}</p>}{items.length > 0 && <ul className="mt-1.5 grid list-disc gap-1 pl-5 marker:text-saffron-deep">{items.map((l, j) => <li key={j}>{bold(l.replace(/^\s*[-*•] /, ''))}</li>)}</ul>}</div>;
  });
}

function PreviewCard({ card, active, replies, onSay }: { card: Extract<StoredCard, { type: 'preview' }>; active: boolean; replies: string[]; onSay: (text: string) => void }) {
  const { preview, stage } = card;
  const { online } = useStore();
  const left = useCountdown(active ? preview.expiresAt : null);
  const { cart } = preview;
  // Previews saved before this check list existed have none.
  const checks = (preview as { checks?: typeof preview.checks }).checks ?? [];
  return (
    <article className="max-w-xl rounded-3xl border-2 border-saffron bg-paper p-4 sm:p-6" aria-label="Order preview">
      <h3 className="text-2xl leading-none">{stage === 'second' ? 'Second check' : 'Order preview'}</h3><p className="mt-1 text-soft">From {cart.restaurant?.name}</p>
      <ul className="my-3 divide-y divide-line border-y border-line">{cart.items.map((i) => <li key={i.itemId} className="flex items-center gap-2 py-2"><DietMark type={i.vegType} /><span className="min-w-0 flex-1">{i.quantity} × {i.name}</span><span className="tabular-nums">{inr(i.lineTotalPaise)}</span></li>)}</ul>
      <p className="figure flex justify-between text-2xl"><span>Total</span><span>{inr(cart.totalPaise)}</span></p>
      <p className="mt-2 flex gap-2 text-sm text-soft"><MapPin className="size-4 shrink-0 translate-y-0.5" aria-hidden />{preview.address}</p>
      <p className="mt-1 flex gap-2 text-sm text-soft"><Clock className="size-4 shrink-0 translate-y-0.5" aria-hidden />About {cart.etaMinutes} minutes</p>
      {checks.length > 0 && <details className="group mt-3 border-t border-line pt-2" open={stage === 'first' && checks.some((c) => c.status !== 'pass')}><summary className="flex min-h-10 items-center gap-2 text-sm font-semibold">{checks.filter((c) => c.status === 'pass').length} of {checks.length} checks passed<ChevronDown className="size-4 transition group-open:rotate-180" aria-hidden /></summary><Checks checks={checks} className="pt-1 pb-2" /></details>}
      {active && (left > 0
        ? <div className="mt-4 flex flex-wrap items-center gap-2"><Button disabled={!online} onClick={() => onSay(replies[0] ?? 'Yes, place the order')}>{stage === 'second' ? `Yes, pay ${inr(cart.totalPaise)}` : 'Yes, place it'}</Button><Button tone="outline" onClick={() => onSay(replies[2] ?? 'No, not yet')}>Not yet</Button><span className="ml-auto text-sm text-soft tabular-nums">{clock(left)}</span></div>
        : <div className="mt-4 flex flex-wrap items-center gap-3"><Button onClick={() => onSay('Checkout')}>Preview again</Button><span className="text-sm text-soft">This preview has expired.</span></div>)}
    </article>
  );
}

function DishCards({ card }: { card: Extract<StoredCard, { type: 'dishes' }> }) {
  const { cart } = useStore();
  const { add, change, busy, dialog } = useMyCart();
  const inCart = new Map(cart?.items.map((i) => [i.dishId, i.quantity]));
  return (
    <section aria-label={card.title}>
      <h3 className="mb-2.5 text-2xl">{card.title}</h3>
      <div className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pt-1 pb-6 scrollbar-none sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fill,minmax(12.5rem,1fr))] sm:overflow-visible sm:px-0">
        {card.dishes.map((d, i) => <DishCard key={d.id} dish={d} index={i + 1} className="w-60 shrink-0 animate-rise snap-start sm:w-auto" onAdd={(x) => void add(x)} onChange={(id, q) => void change(id, q)} quantity={inCart.get(d.id)} busy={busy === d.id} />)}
      </div>
      {dialog}
    </section>
  );
}

function UserMessage({ message: m, onEdit }: { message: ChatMessage; onEdit?: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft !== null) {
    return (
      <form data-role="user" className="ml-auto grid w-full max-w-xl scroll-mt-20 gap-2 lg:scroll-mt-6" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { setDraft(null); onEdit!(draft.trim()); } }}>
        <label htmlFor={`edit-${m.id}`} className="sr-only">Edit your message</label>
        <textarea id={`edit-${m.id}`} autoFocus maxLength={1000} rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form!.requestSubmit(); } else if (e.key === 'Escape') setDraft(null); }} className="field py-3" />
        <div className="flex items-center justify-end gap-2"><span className="mr-auto text-sm text-soft">Replies after this one are replaced.</span><Button size="sm" tone="ghost" onClick={() => setDraft(null)}>Cancel</Button><Button size="sm" type="submit" disabled={!draft.trim()}>Send again</Button></div>
      </form>
    );
  }
  return (
    <div className="group flex scroll-mt-20 items-center justify-end gap-1 lg:scroll-mt-6">
      {onEdit && <IconButton label="Edit this message" onClick={() => setDraft(m.content)} className="size-9 text-soft opacity-70 group-hover:opacity-100 focus-visible:opacity-100"><Pencil className="size-4" aria-hidden /></IconButton>}
      <p data-role="user" className="max-w-[85%] scroll-mt-20 animate-rise rounded-3xl rounded-br-md bg-ink px-4 py-2.5 break-words whitespace-pre-wrap text-paper">{m.content}</p>
    </div>
  );
}

/** What Genie is doing, read from real events only. */
function moodOf(m: ChatMessage, awaiting: boolean, live: { [id: string]: { status: string } }): Mood {
  if (m.pending) return m.trace.some((t) => t.status === 'running') ? 'searching' : 'thinking';
  const order = m.cards.findLast((c) => c.type === 'order')?.order;
  if (order) { const s = live[order.id]?.status ?? order.status; return s === 'DELIVERED' ? 'celebrating' : s === 'CANCELLED' ? 'idle' : 'tracking'; }
  return awaiting ? 'waiting' : m.cards.length ? 'recommending' : 'idle';
}

const asText = (m: ChatMessage) => [m.content, ...m.cards.map((c) => (c.type === 'dishes' ? [c.title, ...c.dishes.map((d, i) => `${i + 1}. ${d.name}, ${d.restaurantName}, ${inr(d.pricePaise)}, rated ${d.rating}`)].join('\n') : c.type === 'preview' ? [`From ${c.preview.cart.restaurant?.name}`, ...c.preview.cart.items.map((i) => `${i.quantity} × ${i.name}, ${inr(i.lineTotalPaise)}`), `Total ${inr(c.preview.cart.totalPaise)}`].join('\n') : c.type === 'order' ? `Order ${c.order.id}, ${c.order.restaurantName}, ${inr(c.order.totalPaise)}` : c.whatIf.options.map((o) => `${o.restaurantName}: ${o.lines.map((l) => `${l.quantity} × ${l.dish.name}`).join(', ')}, ${inr(o.totalPaise)}, ${o.etaMinutes} min`).join('\n')))].filter(Boolean).join('\n\n').replace(/\*\*/g, '');

/** `replies` are the suggested answers, in the language of the conversation. */
export function Message({ message: m, last, awaiting, replies, onSay, onEdit, onAgain }: { message: ChatMessage; last: boolean; awaiting: boolean; replies: string[]; onSay: (text: string) => void; onEdit?: (text: string) => void; onAgain?: () => void }) {
  const { orders, toast } = useStore();
  if (m.role === 'user') return <UserMessage message={m} onEdit={onEdit} />;
  // What needs an answer comes first. The dishes it was picked from follow.
  const urgent = (c: StoredCard) => c.type === 'preview' || c.type === 'order';
  const cards = [...m.cards.filter(urgent), ...m.cards.filter((c) => !urgent(c))];
  const lastPreview = cards.findLastIndex((c) => c.type === 'preview');
  const mood = moodOf(m, awaiting, orders);
  const copy = async () => { try { await navigator.clipboard.writeText(asText(m)); toast('Copied'); } catch { toast('Your browser did not allow copying.', 'error'); } };
  return (
    <div className="grid min-w-0 gap-x-4 sm:grid-cols-[4.5rem_minmax(0,1fr)]">
      <div className="max-sm:mb-2">{(last || m.pending) && <Genie mood={mood} className="w-14 sm:sticky sm:top-6 sm:w-18" />}</div>
      <div className="min-w-0">
        <span className="sr-only">Genie said:</span>
        <FoundPanel trace={m.trace} pending={m.pending} />
        {m.pending && !m.content && !m.trace.length && <p className="pt-3 text-soft">Reading your message</p>}
        {m.content && <div className={cn('text-[1.08rem] leading-relaxed', m.failed && 'text-chilli')}><RichText text={m.content} /></div>}
        {m.cards.length > 0 && (
          <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4">
            {cards.map((c, i) => (c.type === 'dishes' ? <DishCards key={i} card={c} /> : c.type === 'order' ? <OrderCard key={i} order={c.order} /> : c.type === 'whatif' ? <WhatIfCard key={i} view={c.whatIf} /> : <PreviewCard key={i} card={c} active={awaiting && i === lastPreview} replies={replies} onSay={onSay} />))}
          </div>
        )}
        {!m.pending && m.content && <div className="mt-1 -ml-2.5 flex"><IconButton label="Copy this reply" onClick={() => void copy()} className="size-9 text-soft"><Copy className="size-4" aria-hidden /></IconButton>{onAgain && <IconButton label="Ask again" onClick={onAgain} className="size-9 text-soft"><RotateCw className="size-4" aria-hidden /></IconButton>}</div>}
      </div>
    </div>
  );
}

const PICK = 'min-h-9 max-w-full appearance-none rounded-full border py-1 pr-8 pl-3.5 text-sm font-medium transition';
function Limit({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  const list = value && !options.some(([v]) => v === value) ? [...options, [value, label === 'Budget' ? `Under ₹${value}` : label === 'Time' ? `In ${value} min` : `${value} and up`] as [string, string]] : options;
  return (
    <span className="relative shrink-0">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={cn(PICK, value ? 'border-ink bg-ink text-paper' : 'border-line bg-paper hover:border-ink/40')}>{list.map(([v, l]) => <option key={v} value={v} className="bg-paper text-ink">{l}</option>)}</select>
      <ChevronDown className={cn('pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2', value ? 'text-paper' : 'text-soft')} aria-hidden />
    </span>
  );
}
/**
 * The limits Genie is working with, always in view. Diet and allergies are shown but not editable here: changing them
 * needs an explicit save in the profile, which the server then applies to every search, cart and checkout.
 */
export function LimitsBar({ constraints: c, changed, onChange }: { constraints: OrderConstraints; changed: ChatLimits; onChange: (l: ChatLimits) => void }) {
  const { me } = useStore();
  const pick = <K extends keyof ChatLimits>(k: K, known: ChatLimits[K] | undefined) => (k in changed ? changed[k] : known) ?? null;
  const [max, eta, rating] = [pick('maxPaise', c.maxPaise), pick('maxEtaMinutes', c.maxEtaMinutes), pick('minRating', c.minRating)];
  const spice = pick('spice', c.minSpice && c.minSpice >= 3 ? 'spicy' : c.maxSpice !== undefined && c.maxSpice <= 2 ? 'mild' : null);
  const allergens = [...(me?.allergens ?? []), ...(me?.untrackedAllergens ?? [])];
  return (
    <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-2.5 scrollbar-none sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Limits for this conversation">
      <Link to="/profile" title="Change this in your profile" className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full bg-leaf-pale px-3.5 text-sm font-semibold text-leaf hover:underline"><Lock className="size-3.5" aria-hidden />{DIET_LABEL[c.diet ?? me?.diet ?? 'veg']}{allergens.length > 0 && `, no ${allergens.map((a) => allergenLabel(a).toLowerCase()).join(', ')}`}</Link>
      <Limit label="Budget" value={max ? String(max / 100) : ''} options={[['', 'Any budget'], ['150', 'Under ₹150'], ['200', 'Under ₹200'], ['300', 'Under ₹300'], ['500', 'Under ₹500'], ['1000', 'Under ₹1,000']]} onChange={(v) => onChange({ maxPaise: v ? Number(v) * 100 : null })} />
      <Limit label="Time" value={eta ? String(eta) : ''} options={[['', 'Any time'], ['30', 'In 30 min'], ['40', 'In 40 min'], ['60', 'In 60 min']]} onChange={(v) => onChange({ maxEtaMinutes: v ? Number(v) : null })} />
      <Limit label="Spice" value={spice ?? ''} options={[['', 'Any spice'], ['mild', 'Mild'], ['spicy', 'Spicy']]} onChange={(v) => onChange({ spice: (v || null) as ChatLimits['spice'] })} />
      <Limit label="Rating" value={rating ? String(rating) : ''} options={[['', 'Any rating'], ['3.5', '3.5 and up'], ['4', '4 and up'], ['4.5', '4.5 and up']]} onChange={(v) => onChange({ minRating: v ? Number(v) : null })} />
    </div>
  );
}

const readLang = (): VoiceLang => (localStorage.getItem('voice-lang') === 'hi-IN' ? 'hi-IN' : 'en-IN');
const REACH = [10, 18, 26, 16, 24, 12, 20, 14, 22, 10];

/** Microphone, language and typed text in one box. The bars move with the real loudness. */
export function Composer({ onSend, onStop, streaming, speaking, onSpeaking, placeholder = 'Something spicy under ₹300, kuch bhi…', id = 'message', compact }: { onSend: (text: string) => void; onStop: () => void; streaming: boolean; speaking?: boolean; onSpeaking?: (on: boolean) => void; placeholder?: string; id?: string; compact?: boolean }) {
  const [text, setText] = useState('');
  const [lang, setLang] = useState<VoiceLang>(readLang);
  const { toast, online } = useStore();
  const box = useRef<HTMLTextAreaElement>(null);
  const bars = useRef<HTMLSpanElement>(null);
  const send = (value: string) => { const v = value.trim(); if (!v || streaming) return; setText(''); onSend(v); };
  const voice = useSpeechInput({ lang, onText: setText, onFinal: send, onError: (m) => toast(m, 'error') });
  useMicLevel(voice.listening, bars);
  useEffect(() => { const el = box.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 160)}px`; } }, [text]);
  // "/" jumps to the message box, unless the user is already typing somewhere.
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === '/' && !e.ctrlKey && !e.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) { e.preventDefault(); box.current?.focus(); } }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, []);
  const switchLang = () => { const next = lang === 'en-IN' ? 'hi-IN' : 'en-IN'; localStorage.setItem('voice-lang', next); setLang(next); };
  return (
    <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="rounded-3xl border border-line bg-paper p-2 shadow-lift focus-within:border-saffron-deep">
      <label htmlFor={id} className="sr-only">Message Genie</label>
      <textarea id={id} ref={box} rows={1} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } if (e.key === 'Escape' && streaming) onStop(); }}
        placeholder={voice.listening ? 'Listening…' : online ? placeholder : 'You are offline'} aria-keyshortcuts="/" className="block max-h-40 w-full resize-none bg-transparent px-3 py-2.5 text-base outline-none placeholder:text-soft" />
      <div className="flex items-center gap-1">
        <IconButton label={voice.listening ? 'Stop listening' : 'Speak your order'} aria-pressed={voice.listening} onClick={voice.listening ? voice.stop : voice.start} disabled={streaming || !online} className={cn('rounded-full', voice.listening && 'bg-chilli text-paper hover:bg-chilli')}><Mic className="size-5" aria-hidden /></IconButton>
        <button type="button" onClick={switchLang} className="min-h-11 min-w-11 rounded-full px-2.5 text-sm font-semibold text-soft hover:bg-sand" aria-label={`Voice language: ${lang === 'en-IN' ? 'English and Hinglish' : 'Hindi'}. Switch`} title="Voice input language">{lang === 'en-IN' ? 'EN' : 'हिं'}</button>
        {canSpeak && onSpeaking && <IconButton label={speaking ? 'Stop reading replies aloud' : 'Read replies aloud'} aria-pressed={speaking} onClick={() => onSpeaking(!speaking)} className={cn('rounded-full', speaking && 'bg-peach text-ember')}>{speaking ? <Volume2 className="size-5" aria-hidden /> : <VolumeX className="size-5" aria-hidden />}</IconButton>}
        {voice.listening && <span role="status" className="flex items-center gap-3 text-sm font-medium text-chilli"><span ref={bars} className="flex h-9 items-center gap-0.5" aria-hidden>{REACH.map((r, i) => <span key={i} className="voicebar w-1 rounded-full bg-chilli" style={{ ['--reach' as string]: `${r}px` }} />)}</span>Listening</span>}
        {streaming
          ? <IconButton label="Stop" onClick={onStop} className="ml-auto rounded-full bg-ink text-paper hover:bg-ink/85"><Square className="size-4 fill-current" aria-hidden /></IconButton>
          : <IconButton label="Send" type="submit" disabled={!text.trim() || !online} className="ml-auto rounded-full bg-saffron text-char hover:bg-saffron-deep"><SendHorizontal className="size-5" aria-hidden /></IconButton>}
      </div>
      {compact && <span className="sr-only">Genie changes the plate shown here.</span>}
    </form>
  );
}
