/**
 * One-off build helper: downloads the lead photo of each dish's Wikipedia article (openly licensed files only)
 * into web/public/dishes and records author and licence. Photos are committed, so the app never hot-links.
 *   npx tsx scripts/fetch-images.ts [--only=slug,slug]
 */
import { access, readFile, writeFile } from 'node:fs/promises';

/** slug → English Wikipedia article */
const ARTICLES: Record<string, string> = {
  'aloo-paratha': 'Aloo paratha', 'bhel-puri': 'Bhelpuri', 'butter-chicken': 'Butter chicken', 'chettinad-chicken': 'Chicken Chettinad', 'chicken-kathi-roll': 'Kati roll', 'chocolate-brownie': 'Chocolate brownie', 'chole-bhature': 'Chole bhature', 'crab-masala': 'Chilli crab', dabeli: 'Dabeli',
  'dal-makhani': 'Dal makhani', biryani: 'Biryani', 'egg-fried-rice': 'Fried rice', 'fish-fry': 'Fish fry', 'fruit-custard': 'Fruit salad', 'grilled-chicken-bowl': 'Chicken tikka', 'gulab-jamun': 'Gulab jamun', 'hyderabadi-chicken-biryani': 'Hyderabadi biryani', 'idli-sambar': 'Idli', 'jeera-rice': 'Jeera rice', yakisoba: 'Yakisoba', 'matar-paneer': 'Mattar paneer', 'fried-noodles': 'Fried noodles',
  'kung-pao-chicken': 'Kung Pao chicken', 'lemon-rice': 'Chitranna', 'masala-dosa': 'Masala dosa', 'medu-vada': 'Medu vada', 'millet-khichdi': 'Khichdi', 'mysore-masala-dosa': 'Dosa (food)', 'paneer-butter-masala': 'Paneer makhani', 'paneer-tikka-salad': 'Paneer tikka', 'pani-puri': 'Panipuri', 'pav-bhaji': 'Pav bhaji', 'peanut-chikki': 'Chikki',
  'prawn-curry': 'Chingri malai curry', 'quinoa-salad': 'Tabbouleh', rasmalai: 'Ras malai', 'rava-upma': 'Upma', 'rogan-josh': 'Rogan josh', 'schezwan-fried-rice': 'Pulihora', 'sprouts-chaat': 'Chaat', 'vada-pav': 'Vada pav', 'veg-dum-biryani': 'Pilaf', 'veg-hakka-noodles': 'Hakka noodles', 'veg-manchurian': 'Gobi manchurian', 'veg-thali': 'Thali',
};
const FREE = /^(cc0|cc by(-sa)?( \d.*)?$|public domain|pd\b)/i;
const strip = (s = '') => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** Serial, unhurried, and gives up after three refusals. */
async function polite(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    await new Promise((r) => setTimeout(r, 700));
    const res = await fetch(url, { headers: { 'User-Agent': 'dish-photo-fetcher/1.0 (one-off build script)' } });
    if (res.status !== 429 && res.status !== 503) return res;
    if (attempt === 3) throw new Error(`rate limited by ${new URL(url).host}`);
    await new Promise((r) => setTimeout(r, Math.min(60, Number(res.headers.get('retry-after') ?? 15)) * 1000));
  }
}
interface Page { title: string; pageimage?: string; imageinfo?: { thumburl: string; mime: string; descriptionurl: string; extmetadata: Record<string, { value: string } | undefined> }[] }
interface Reply { query?: { normalized?: { from: string; to: string }[]; redirects?: { from: string; to: string }[]; pages: Record<string, Page> }; error?: { info: string } }
async function query(host: string, titles: string[], params: Record<string, string>): Promise<(t: string) => Page | undefined> {
  const pages: Page[] = []; const alias = new Map<string, string>();
  for (let i = 0; i < titles.length; i += 45) {
    const body = (await (await polite(`https://${host}/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', redirects: '1', titles: titles.slice(i, i + 45).join('|'), ...params })}`)).json()) as Reply;
    if (!body.query) throw new Error(body.error?.info ?? 'no result');
    pages.push(...Object.values(body.query.pages));
    for (const x of [...(body.query.normalized ?? []), ...(body.query.redirects ?? [])]) alias.set(x.from, x.to);
  }
  return (t) => { let k = t; for (let n = 0; n < 3 && alias.has(k); n++) k = alias.get(k)!; return pages.find((p) => p.title === k); };
}

const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const jobs = Object.entries(ARTICLES).filter(([s]) => !only || only.includes(s));
const credits = JSON.parse(await readFile('web/public/dishes/credits.json', 'utf8').catch(() => '{}')) as Record<string, unknown>;
const article = await query('en.wikipedia.org', jobs.map(([, t]) => t), { prop: 'pageimages', piprop: 'name', pilimit: '50' });
const files = new Map(jobs.flatMap(([slug, t]) => { const f = article(t)?.pageimage; return f ? [[slug, `File:${f.replaceAll('_', ' ')}`] as const] : []; }));
const info = await query('commons.wikimedia.org', [...new Set(files.values())], { prop: 'imageinfo', iiprop: 'url|mime|extmetadata', iiurlwidth: '640' });
for (const [slug] of jobs) {
  const file = files.get(slug); const i = file ? info(file)?.imageinfo?.[0] : undefined;
  const licence = strip(i?.extmetadata.LicenseShortName?.value);
  if (!i || !FREE.test(licence) || !/jpeg|png/.test(i.mime)) { console.log('skip', slug, file ?? 'no photo', licence); continue; }
  const target = `web/public/dishes/${slug}.jpg`;
  if (!only && await access(target).then(() => true, () => false)) continue;
  const img = await polite(i.thumburl);
  if (!img.ok || !img.headers.get('content-type')?.startsWith('image/')) { console.log('failed', slug, img.status); continue; }
  await writeFile(target, Buffer.from(await img.arrayBuffer()));
  credits[slug] = { title: file!.slice(5), author: strip(i.extmetadata.Artist?.value).slice(0, 120) || 'Unknown', licence, source: i.descriptionurl };
  await writeFile('web/public/dishes/credits.json', JSON.stringify(credits, null, 1));
}
console.log(Object.keys(credits).length, 'photos');
