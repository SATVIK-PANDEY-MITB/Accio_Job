import { expect, test as base, type Page } from '@playwright/test';

/** Every test fails on an uncaught error or a console error, so broken pages cannot pass by accident. */
export const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    // Refusals the app handles (409, 422 and so on) are logged by the browser as failed resources.
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
    await use(page);
    expect(problems).toEqual([]);
  },
});
export { expect };

interface Persona { diet?: string; allergens?: string[]; city?: string; budget?: number | null; name?: string }
/** Signs up through the real API, using the page's own cookies. */
export async function signIn(page: Page, p: Persona = {}): Promise<void> {
  const email = `e2e-${crypto.randomUUID()}@example.com`;
  expect((await page.request.post('/api/auth/signup', { data: { name: p.name ?? 'Asha Rao', email, password: 'e2e-password-1' } })).status()).toBe(201);
  expect((await page.request.patch('/api/profile', { data: { diet: p.diet ?? 'veg', allergens: p.allergens ?? [], city: p.city ?? 'Bengaluru', budget: p.budget ?? null } })).ok()).toBe(true);
}
export async function ask(page: Page, text: string): Promise<void> {
  await page.getByLabel('Message Genie').fill(text);
  await page.keyboard.press('Enter');
}
export const lastReply = (page: Page) => page.getByRole('log');
/** Nothing may be cut off sideways: not the page, and not a panel inside it that is meant to scroll up and down only. */
export const noSideScroll = async (page: Page) => expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('main, main *, aside, [role=dialog]')]
  .filter((e) => { const s = getComputedStyle(e); return e === document.documentElement || (s.overflowY === 'auto' && s.overflowX === 'auto' && e.scrollHeight >= e.clientHeight && !e.matches('.overflow-x-auto, pre, textarea')); })
  .filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `${e.tagName}.${String(e.className).slice(0, 60)}`))).toEqual([]);
