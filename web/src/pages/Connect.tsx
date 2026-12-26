import { Copy, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Genie } from '../components/Genie.tsx';
import { Logo } from '../components/Logo.tsx';
import { Page, PageHeader } from '../components/Shell.tsx';
import { Button, buttonClass, Dialog, Failed, IconButton, SkeletonRows } from '../components/ui.tsx';
import { api, ApiError, post, useLoad } from '../lib/api.ts';
import { dateTime } from '../lib/format.ts';
import { photoFile } from '../lib/photos.ts';
import { useStore } from '../lib/store.tsx';

interface TokenRow { id: string; label: string; hint: string; createdAt: string; lastUsedAt: string | null }
const TOOLS = [['search_restaurants', 'Find restaurants whose dishes fit a request'], ['get_menu', 'Read one menu, checked against your diet'], ['add_to_cart', 'Add a dish, within your limits'], ['view_cart', 'See items, total and warnings'], ['preview_order', 'Get the exact total and a one-time confirmation'], ['place_order', 'Order, only with that confirmation'], ['track_order', 'Follow an order'], ['cancel_order', 'Cancel before cooking starts']] as const;

function Snippet({ title, code }: { title: string; code: string }) {
  const { toast } = useStore();
  const copy = async () => { try { await navigator.clipboard.writeText(code); toast('Copied'); } catch { toast('Could not copy. Select the text and copy it.', 'error'); } };
  return <div className="min-w-0"><div className="flex items-center justify-between"><h3 className="text-lg">{title}</h3><IconButton label={`Copy: ${title}`} onClick={() => void copy()}><Copy className="size-4" aria-hidden /></IconButton></div><pre className="overflow-x-auto rounded-xl bg-night p-4 text-sm leading-relaxed text-cream" tabIndex={0}>{code}</pre></div>;
}

export function ConnectPage() {
  const { data, error, reload } = useLoad<TokenRow[]>('/api/tokens');
  const { toast } = useStore();
  const [fresh, setFresh] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<TokenRow | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `${location.origin}/mcp`;
  const fail = (e: unknown) => toast(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.', 'error');
  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    try { setFresh((await post<{ token: string }>('/api/tokens', { label: String(new FormData(form).get('label')) })).token); form.reset(); reload(); } catch (err) { fail(err); } finally { setBusy(false); }
  };
  const revoke = async () => { try { await api(`/api/tokens/${revoking!.id}`, { method: 'DELETE' }); toast('Token revoked. It stopped working at once.'); setRevoking(null); setFresh(null); reload(); } catch (e) { fail(e); } };
  const token = fresh ?? 'YOUR_TOKEN';
  return (
    <Page className="max-w-4xl">
      <PageHeader title="Connect via MCP">Let Claude, or any client that speaks the Model Context Protocol, order for you. Your diet, allergies and spending checks still apply.</PageHeader>
      <section className="mb-10">
        <h2 className="mb-3 text-2xl">Access tokens</h2>
        <form onSubmit={(e) => void create(e)} className="flex flex-wrap items-end gap-2"><div className="min-w-0 flex-1 basis-60"><label htmlFor="label" className="mb-1.5 block font-semibold">Name the app that will use it</label><input id="label" name="label" className="field" required maxLength={60} placeholder="Claude on my laptop" /></div><Button type="submit" busy={busy}>Create token</Button></form>
        {fresh && <div role="status" className="mt-4 rounded-2xl bg-peach p-4"><p className="mb-2 font-semibold">Copy this now. It is not shown again.</p><Snippet title="Your token" code={fresh} /><p className="mt-2 text-sm">Anyone who has it can use your cart and orders. Keep it private.</p></div>}
        <div className="mt-5">
          {error && <Failed error={error} onRetry={reload} />}
          {!data && !error && <SkeletonRows rows={2} className="h-14" />}
          {data?.length === 0 && <p className="text-soft">No tokens yet.</p>}
          <ul>{data?.map((t) => <li key={t.id} className="flex items-center justify-between gap-3 border-b border-line py-3"><span className="min-w-0"><span className="block truncate font-semibold">{t.label}</span><span className="text-sm text-soft"><code>{t.hint}</code>, {t.lastUsedAt ? `last used ${dateTime(t.lastUsedAt)}` : 'never used'}</span></span><IconButton label={`Revoke ${t.label}`} onClick={() => setRevoking(t)}><Trash2 className="size-4" aria-hidden /></IconButton></li>)}</ul>
        </div>
      </section>
      <section className="mb-10 grid gap-5"><h2 className="text-2xl">Set it up</h2>
        <Snippet title="Server address (Streamable HTTP)" code={url} />
        <Snippet title="Claude Code" code={`claude mcp add --transport http twiggy ${url} --header "Authorization: Bearer ${token}"`} />
        <Snippet title="Any client with a JSON config" code={JSON.stringify({ mcpServers: { twiggy: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)} />
      </section>
      <section><h2 className="mb-2 text-2xl">What it can do</h2><dl>{TOOLS.map(([name, what]) => <div key={name} className="grid gap-x-6 border-b border-line py-2.5 sm:grid-cols-[13rem_1fr]"><dt><code className="font-semibold">{name}</code></dt><dd className="text-soft">{what}</dd></div>)}</dl><p className="mt-3 text-soft">Plus search_dishes, update_cart_item, set_cart, clear_cart, explore_meal and get_recommendations.</p></section>
      <Dialog open={revoking !== null} onClose={() => setRevoking(null)} title="Revoke this token?" description={`${revoking?.label ?? ''} will lose access at once.`}><div className="flex justify-end gap-2"><Button tone="outline" onClick={() => setRevoking(null)}>Keep it</Button><Button tone="danger" onClick={() => void revoke()}>Revoke</Button></div></Dialog>
    </Page>
  );
}

export function CreditsPage() {
  const { data, error, reload } = useLoad<Record<string, { title: string; author: string; licence: string; source: string }>>('/dishes/credits.json');
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-8"><Link to="/" aria-label="Twiggy Genie home"><Logo /></Link>
      <h1 className="mt-10 mb-2 text-4xl">Photo credits</h1><p className="mb-6 text-soft">Dish photos come from Wikimedia Commons and are resized. They show the kind of dish, not the exact plate a restaurant serves.</p>
      {error && <Failed error={error} onRetry={reload} />}{!data && !error && <SkeletonRows />}
      <ul>{data && Object.entries(data).map(([slug, c]) => <li key={slug} className="flex gap-4 border-b border-line py-3"><img src={photoFile(`/dishes/${slug}.jpg`, 360)} alt="" loading="lazy" className="size-16 shrink-0 rounded-full object-cover" /><p className="min-w-0 break-words"><a href={c.source} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">{c.title}</a><br /><span className="text-sm text-soft">{c.author}, {c.licence}</span></p></li>)}</ul>
    </main>
  );
}
const PRIVACY: [string, string][] = [
  ['What is stored', 'Your name, email, food rules, delivery place, cart, orders, saved plates, groups and chats. Passwords and access tokens are stored only as hashes, so nobody can read them back.'],
  ['What the AI sees', 'When you chat, your messages, your food rules and the results of the tools it uses are sent to the language model provider, Google Gemini. A tool result can include your delivery address. Your email, password and access tokens are never sent.'],
  ['Location and voice', 'Your location is used only if you tap a location button. Speech is turned into text by your browser, which may use its maker’s own service. The app does not record audio.'],
  ['Cookies', 'One cookie keeps you logged in. There are no advertising or tracking cookies.'],
  ['Money and food', 'Restaurants, deliveries and orders are simulated. No payment details are asked for, and no food is sent.'],
  ['Your choices', 'On your profile you can download everything as a file, switch off taste memory, or delete your account and all of its data.'],
];
export const PrivacyPage = () => (
  <main className="mx-auto max-w-3xl px-4 py-6 sm:px-8"><Link to="/" aria-label="Twiggy Genie home"><Logo /></Link>
    <h1 className="mt-10 mb-6 text-4xl">Your data, in plain words</h1>
    {PRIVACY.map(([title, body]) => <section key={title} className="border-t border-line py-5"><h2 className="mb-1.5 text-2xl">{title}</h2><p className="text-soft">{body}</p></section>)}
  </main>
);
export const NotFoundPage = () => <main className="grid min-h-full place-items-center p-6 text-center"><div><Genie mood="searching" decorative className="mx-auto mb-5 w-40" /><h1 className="headline text-5xl">That page is not on the menu</h1><p className="mt-2 mb-6 text-soft">The link may be old or mistyped.</p><Link to="/" className={buttonClass()}>Back to the start</Link></div></main>;
