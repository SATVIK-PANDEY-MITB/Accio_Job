import { ask, expect, signIn, test } from './helpers.ts';
import type { Page } from '@playwright/test';

const cart = async (page: Page) => (await page.request.get('/api/cart')).json();
/** Puts the first few safe dishes of an open North Indian kitchen on the plate through the real API. */
async function fillPlate(page: Page, count: number): Promise<{ id: string; name: string }[]> {
  const { restaurants } = await (await page.request.get('/api/restaurants?open_only=true&cuisine=North%20Indian&limit=1')).json();
  const { dishes } = await (await page.request.get(`/api/restaurants/${restaurants[0].id}`)).json();
  const pick = dishes.filter((d: { blockedBy: string[] }) => !d.blockedBy.length).slice(0, count);
  expect((await page.request.put('/api/cart', { data: { lines: pick.map((d: { id: string }) => ({ dishId: d.id, quantity: 1 })) } })).ok()).toBe(true);
  return pick;
}

test('the thali, the cart and the server are the same plate', async ({ page }) => {
  await signIn(page, { budget: 1500 });
  await page.goto('/thali');
  await page.getByRole('region', { name: 'Kitchens' }).getByRole('button').first().click();
  const shelf = page.getByRole('region', { name: 'Dishes to add' });
  const plate = page.getByRole('list', { name: 'On your plate' });
  await shelf.getByRole('button', { name: /^Add / }).first().click();
  await expect(plate.getByRole('button')).toHaveCount(1);
  // Dragging onto the empty rim adds. Dragging onto a bowl replaces it.
  await shelf.getByRole('button', { name: /^Add / }).nth(3).dragTo(page.locator('[data-plate]'), { targetPosition: { x: 60, y: 280 } });
  await expect(plate.getByRole('button')).toHaveCount(2);
  await plate.getByRole('button').first().click();
  await page.getByRole('button', { name: /^One more/ }).first().click();
  await expect.poll(async () => (await cart(page)).itemCount).toBe(3);
  await page.getByRole('button', { name: 'Undo last change' }).click();
  await expect.poll(async () => (await cart(page)).itemCount).toBe(2);
  // A change made elsewhere, for example by an MCP client, shows up without a reload.
  await page.request.delete('/api/cart');
  await expect(plate.getByRole('button')).toHaveCount(0);
});

test('words change the plate only after a yes', async ({ page }) => {
  await signIn(page);
  await page.goto('/thali');
  await fillPlate(page, 3);
  const before = await cart(page);
  await page.getByRole('region', { name: 'Change the plate in words' }).getByRole('button', { name: 'Make this meal cheaper' }).click();
  const best = page.getByRole('article', { name: /Best value/ });
  await expect(best).toBeVisible();
  expect((await cart(page)).totalPaise).toBe(before.totalPaise);
  await best.getByRole('button', { name: 'Use this plate' }).click();
  await expect.poll(async () => (await cart(page)).totalPaise).toBeLessThan(before.totalPaise);
});

test('what-if compares without touching the cart, then applies one option', async ({ page }) => {
  await signIn(page, { allergens: ['peanut'] });
  await fillPlate(page, 2);
  const before = await cart(page);
  await page.goto('/what-if');
  await page.getByRole('button', { name: 'Get it 10 minutes sooner' }).click();
  const option = page.getByRole('article').first();
  await expect(option).toBeVisible();
  expect(await cart(page)).toEqual(before);
  await option.getByRole('button', { name: 'Use this plate' }).click();
  await expect.poll(async () => (await cart(page)).etaMinutes).toBeLessThanOrEqual(before.etaMinutes - 10);
  expect((await cart(page)).items.every((i: { allergens?: string[] }) => !i.allergens?.includes('peanut'))).toBe(true);
});

test('a plate can be saved, and is checked again when it comes back', async ({ page }) => {
  await signIn(page);
  await fillPlate(page, 2);
  await page.goto('/cart');
  await page.getByRole('button', { name: 'Save plate' }).click();
  await page.getByRole('dialog').getByRole('textbox').first().fill('Friday dinner');
  await page.getByRole('dialog').getByRole('button', { name: 'Save plate' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.request.delete('/api/cart');
  await page.goto('/saved');
  await expect(page.getByRole('heading', { name: 'Friday dinner' })).toBeVisible();
  await page.getByRole('button', { name: /^Use, ₹/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Put it on/ }).click();
  await expect.poll(async () => (await cart(page)).itemCount).toBe(2);
});

test('surprise me never orders, and dishes can be compared', async ({ page }) => {
  await signIn(page, { diet: 'jain' });
  await page.goto('/discover');
  await page.getByRole('button', { name: 'Surprise me' }).click();
  await page.getByRole('button', { name: 'Put it on my plate' }).click();
  await expect.poll(async () => (await cart(page)).itemCount).toBe(1);
  expect(await (await page.request.get('/api/orders')).json()).toEqual([]);
  const compare = page.getByRole('button', { name: /^Compare/ });
  await compare.nth(0).click(); await compare.nth(1).click();
  await page.getByRole('button', { name: 'Compare 2' }).click();
  await expect(page.getByRole('heading', { name: 'Side by side' })).toBeVisible();
});

test('a question can be edited and asked again', async ({ page }) => {
  await signIn(page);
  await page.goto('/genie');
  await ask(page, 'something spicy under 300');
  await expect(page.getByRole('heading', { name: 'Top matches' })).toBeVisible();
  await page.getByRole('button', { name: /^Edit/ }).click();
  const box = page.locator('[data-role=user] textarea, form textarea').first();
  await box.fill('something mild under 400'); await box.press('Enter');
  await expect(page.locator('[data-role=user]')).toHaveText('something mild under 400');
  await expect(page.locator('[data-role=user]')).toHaveCount(1);
});

test('skipping setup works, and the colour theme is remembered', async ({ page }) => {
  await page.request.post('/api/auth/signup', { data: { name: 'Asha Rao', email: `e2e-${crypto.randomUUID()}@example.com`, password: 'e2e-password-1' } });
  await page.goto('/welcome');
  await page.getByRole('button', { name: 'Skip and show me everything' }).click();
  await expect(page).toHaveURL(/\/genie/);
  await page.goto('/profile');
  await page.getByRole('radio', { name: 'Dark' }).or(page.getByRole('button', { name: 'Dark', exact: true })).first().click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('group votes, budget, QR code and bill split', async ({ page, browser }) => {
  await signIn(page, { diet: 'nonveg', allergens: ['peanut'], name: 'Meera' });
  await page.goto('/groups');
  await page.getByLabel('What is it for?').fill('Friday lunch');
  await page.getByRole('button', { name: 'Create group' }).click();
  await page.getByRole('button', { name: 'QR code' }).click();
  await expect(page.getByRole('img', { name: 'QR code for the invite link' })).toBeVisible();
  await page.keyboard.press('Escape');
  const link = await page.getByLabel('Send this link to your group').inputValue();
  const guest = await (await browser.newContext({ reducedMotion: 'reduce' })).newPage();
  await guest.goto(link);
  await guest.getByLabel('Your name').fill('Kabir');
  await guest.getByText('Jain-friendly vegetarian dishes only').click();
  await guest.getByRole('button', { name: 'Join the group' }).click();
  await guest.getByRole('button', { name: 'Find something for everyone' }).click();
  const fit = guest.getByRole('region', { name: 'Find something for everyone' });
  await fit.getByRole('button', { name: /^Vote for/ }).first().click();
  // The vote reaches the host live. The host never sees the guest's diet.
  await expect(page.getByRole('heading', { name: 'Votes' })).toBeVisible();
  await expect(page.getByText(/Jain/)).toHaveCount(0);
  const seen = await (await guest.request.get(`/api/groups/${new URL(guest.url()).pathname.split('/').pop()}`)).json();
  expect(seen.members.find((m: { name: string }) => m.name === 'Meera').foodRules).toBeNull();
  await page.getByLabel('Budget for the whole order').fill('1200');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(guest.getByText('Budget for the whole order: ₹1,200')).toBeVisible();
  await fit.getByRole('button', { name: 'See menu' }).first().click();
  await guest.getByRole('button', { name: /^Add / }).first().click();
  await expect(page.getByRole('heading', { name: 'Split the bill' })).toBeVisible();
});

test('the installed app opens offline, says so, and never stores private data', async ({ page, context }) => {
  await signIn(page);
  await page.goto('/genie');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect(page.getByLabel('Message Genie')).toBeVisible();
  const cached = await page.evaluate(async () => { const out: string[] = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname); return out; });
  expect(cached).toContain('/index.html');
  expect(cached.filter((p) => /^\/(api|mcp)/.test(p))).toEqual([]);
  await context.setOffline(true);
  await expect(page.getByText(/offline/i).first()).toBeVisible();
  await context.setOffline(false);
});

test('the first page fills in by itself when the server is slow to start', async ({ page }) => {
  let refused = 0;
  await page.route('**/api/showcase*', (route) => (refused++ < 2 ? route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' }) : route.continue()));
  await page.goto('/');
  await expect(page.getByText(/^On the table:/)).toBeVisible({ timeout: 15_000 });
  expect(refused).toBeGreaterThan(2);
});

test('an account can be deleted from the profile, with the password', async ({ page }) => {
  await page.request.post('/api/auth/signup', { data: { name: 'Leela', email: `d-${crypto.randomUUID()}@example.com`, password: 'e2e-password-1' } });
  await page.request.patch('/api/profile', { data: { diet: 'veg', allergens: [], city: 'Pune' } });
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByLabel('Your password').fill('e2e-password-1');
  await page.getByRole('button', { name: 'Delete everything' }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(await (await page.request.get('/api/me')).json()).toBeNull();
});
