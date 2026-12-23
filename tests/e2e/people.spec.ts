import { expect, signIn, test } from './helpers.ts';

test('a group orders from one cart, each with their own diet', async ({ page, browser }) => {
  await signIn(page, { diet: 'nonveg', name: 'Meera' });
  await page.goto('/groups');
  await page.getByLabel('What is it for?').fill('Friday lunch');
  await page.getByRole('button', { name: 'Create group' }).click();
  const link = await page.getByLabel('Send this link to your group').inputValue();

  const guest = await (await browser.newContext()).newPage();
  await guest.goto(link);
  await guest.getByLabel('Your name').fill('Kabir');
  await guest.getByText('Jain-friendly vegetarian dishes only').click();
  await guest.getByRole('button', { name: 'Join the group' }).click();
  await guest.getByRole('button', { name: /South Indian/ }).first().click();
  await expect(guest.getByText(/dish(es)? do(es)? not suit your diet/)).toBeVisible();
  await guest.getByRole('button', { name: /^Add / }).first().click();

  const cart = page.getByRole('complementary', { name: 'Group cart' });
  await expect(cart.getByText('for Kabir')).toBeVisible();
  await page.getByRole('button', { name: /^Add / }).first().click();
  await expect(guest.getByText('for Meera')).toBeVisible();
  await expect(guest.getByRole('button', { name: /^Review order/ })).toHaveCount(0);

  await cart.getByRole('button', { name: /^Review order/ }).click();
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page).toHaveURL(/\/orders\/TG-/);
  await expect(guest.getByText('The order is placed. Thank you, everyone.')).toBeVisible();
  await guest.goto(link);
  await expect(guest.getByText('This invite does not work')).toBeVisible();
});

test('an MCP token works at once and dies when revoked', async ({ page }) => {
  await signIn(page);
  await page.goto('/connect');
  await page.getByLabel('Name the app that will use it').fill('My laptop');
  await page.getByRole('button', { name: 'Create token' }).click();
  const token = (await page.locator('pre', { hasText: /^twg_/ }).textContent())!;
  const call = () => page.request.post('/mcp', { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json, text/event-stream' }, data: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} } });
  const reply = await call();
  expect(reply.status()).toBe(200);
  expect(await reply.text()).toContain('place_order');
  await page.getByRole('button', { name: 'Revoke My laptop' }).click();
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(page.getByText('No tokens yet.')).toBeVisible();
  expect((await call()).status()).toBe(401);
});

test('profile changes apply everywhere, and one user cannot open another user\'s order', async ({ page, browser }) => {
  await signIn(page);
  await page.goto('/profile');
  await page.getByText('Jain-friendly vegetarian dishes only').click();
  await page.getByRole('button', { name: 'Tree nuts' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Profile saved')).toBeVisible();
  const { dishes } = await (await page.request.get('/api/dishes?limit=100')).json();
  expect(dishes.length).toBeGreaterThan(0);
  expect(dishes.every((d: { jainFriendly: boolean; allergens: string[] }) => d.jainFriendly && !d.allergens.includes('tree_nut'))).toBe(true);

  await page.request.post('/api/cart/items', { data: { dishId: dishes[0].id } });
  const preview = await (await page.request.post('/api/orders/preview', { data: {} })).json();
  const { order } = await (await page.request.post('/api/orders', { data: { confirmationId: preview.confirmationId } })).json();
  const stranger = await (await browser.newContext()).newPage();
  await signIn(stranger);
  await stranger.goto(`/orders/${order.id}`);
  await expect(stranger.getByRole('alert')).toBeVisible();
  await expect(stranger.getByText(order.restaurantName)).toHaveCount(0);

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();
  await page.goto('/orders');
  await expect(page).toHaveURL(/\/login/);
});

test('voice input sends what was heard, and explains itself when unavailable', async ({ page, browser }) => {
  // The browser's recogniser needs a real microphone, so this stands in for it. Everything after it is the real app.
  await page.addInitScript(() => {
    class Fake { onresult: ((e: unknown) => void) | null = null; onend: (() => void) | null = null; onerror = null; lang = ''; start() { setTimeout(() => { this.onresult?.({ results: [Object.assign([{ transcript: 'kuch spicy chahiye 300 ke andar' }], { isFinal: true })] }); this.onend?.(); }, 400); } stop() {} abort() {} }
    Object.assign(window, { SpeechRecognition: Fake, webkitSpeechRecognition: Fake });
  });
  await signIn(page);
  await page.goto('/genie');
  await page.getByRole('button', { name: 'Speak your order' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Listening' })).toBeVisible();
  await expect(page.getByRole('article').first()).toBeVisible();
  await expect(page.locator('[data-role=user]')).toHaveText('kuch spicy chahiye 300 ke andar');

  const old = await (await browser.newContext()).newPage();
  await old.addInitScript(() => { Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: undefined }); });
  await signIn(old);
  await old.goto('/genie');
  await old.getByRole('button', { name: 'Speak your order' }).click();
  await expect(old.getByRole('alert')).toContainText('type instead');
});
