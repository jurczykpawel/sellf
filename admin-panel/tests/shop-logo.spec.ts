/**
 * Settings → Shop logo: upload, replace, remove, refused files, the sign-in mail and the customer panel.
 * @see src/components/settings/ShopLogoField.tsx
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestAdmin, loginAsAdmin, supabaseAdmin } from './helpers/admin-auth';
import { getMessage, waitForEmail } from './helpers/mailpit';
import { keepShopBranding, png } from './helpers/shop-logo';

test.describe.configure({ mode: 'serial' });

let admin: Awaited<ReturnType<typeof createTestAdmin>>;
let restore: () => Promise<void>;

test.beforeAll(async () => { admin = await createTestAdmin('shop-logo'); });
test.afterAll(async () => {
  await supabaseAdmin.from('audit_log').delete().eq('performed_by', admin.userId);
  await admin.cleanup();
});
test.beforeEach(async ({ page }) => {
  restore = await keepShopBranding();
  const { data } = await supabaseAdmin.from('shop_config').select('id').single();
  await supabaseAdmin.rpc('set_shop_logo', { p_png_base64: null, p_performed_by: admin.userId });
  await supabaseAdmin.from('shop_config').update({ shop_name: 'Kursy Ani' }).eq('id', data!.id);
  await loginAsAdmin(page, admin.email, admin.password);
});
test.afterEach(async () => { await restore(); });

const logoUrl = async () => (await supabaseAdmin.from('shop_config').select('logo_url').single()).data!.logo_url as string | null;

async function openShop(page: Page) {
  await page.goto('/pl/dashboard/settings');
  await page.getByRole('button', { name: /^Sklep$|^Shop$/ }).click();
  await expect(page.getByTestId('shop-logo-file')).toBeAttached({ timeout: 20000 });
}

const choose = (page: Page, name: string, mimeType: string, buffer: Buffer) =>
  page.getByTestId('shop-logo-file').setInputFiles({ name, mimeType, buffer });

/** A picture made by the browser itself, so JPG and WebP are real files. */
async function drawn(page: Page, type: string, width: number, height: number, color: string): Promise<Buffer> {
  const url = await page.evaluate(([type, width, height, color]) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d')!;
    context.fillStyle = color as string;
    context.fillRect(0, 0, width as number, height as number);
    return canvas.toDataURL(type as string);
  }, [type, width, height, color] as const);
  expect(url.startsWith(`data:${type}`)).toBe(true);
  return Buffer.from(url.split(',')[1], 'base64');
}

/** Width, height and the corner and centre pixels of the stored logo. */
const stored = (page: Page) => page.evaluate(async () => {
  const image = await createImageBitmap(await (await fetch('/auth-email-logo.png', { cache: 'no-store' })).blob());
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  const at = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data);
  return { size: [image.width, image.height], corner: at(1, 1), centre: at(128, 128) };
});

test('upload, replace and remove; the panel follows at once', async ({ page }) => {
  await openShop(page);
  const field = page.getByRole('group', { name: 'Logo sklepu' });
  await expect(field.getByTestId('shop-initial')).toHaveText('K');

  await choose(page, 'logo.webp', 'image/webp', await drawn(page, 'image/webp', 512, 512, '#e2563b'));
  await expect(field.getByRole('img', { name: 'Kursy Ani' })).toBeVisible();
  const first = await logoUrl();
  expect(first).toMatch(/^\/auth-email-logo\.png\?v=[0-9a-f]{16}$/);
  await expect(page.locator('header img[alt="Kursy Ani"]')).toHaveAttribute('src', first!);

  await choose(page, 'banner.jpg', 'image/jpeg', await drawn(page, 'image/jpeg', 600, 200, '#1040c0'));
  await expect.poll(logoUrl).not.toBe(first);
  const banner = await stored(page);
  expect(banner.size).toEqual([256, 256]);
  expect(banner.corner[3]).toBe(0);
  expect(banner.centre[2]).toBeGreaterThan(150);

  await page.goto('/pl/my-products');
  await expect(page.locator('header img[alt="Kursy Ani"]')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /pasek boczny|menu/i }).first().click();
  await expect(page.locator('img[alt="Kursy Ani"]:visible').first()).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });

  await openShop(page);
  await field.getByRole('button', { name: 'Usuń' }).click();
  await expect(field.getByTestId('shop-initial')).toHaveText('K');
  await expect.poll(logoUrl).toBeNull();
  await expect(page.locator('header').getByTestId('shop-initial')).toBeVisible();
  const { data } = await supabaseAdmin.from('audit_log').select('operation').eq('performed_by', admin.userId).eq('table_name', 'shop_logo');
  expect(data!.map(entry => entry.operation)).toContain('DELETE');
});

test('a transparent black logo gets a white square', async ({ page }) => {
  await openShop(page);
  await choose(page, 'black.png', 'image/png', png(64, 32, [0, 0, 0, 200]));
  await expect.poll(logoUrl).not.toBeNull();
  const logo = await stored(page);
  expect(logo.corner).toEqual([255, 255, 255, 255]);
  expect(logo.centre[0]).toBeLessThan(80);
});

test('a refused file shows why and saves nothing', async ({ page }) => {
  await openShop(page);
  const alert = page.getByRole('group', { name: 'Logo sklepu' }).getByRole('alert');
  await choose(page, 'logo.png', 'image/png', Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'));
  await expect(alert).toHaveText('Tego pliku nie da się odczytać jako obrazu. Wybierz inny.');
  await choose(page, 'logo.svg', 'image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
  await expect(alert).toHaveText('Wybierz plik PNG, JPG albo WebP.');
  await choose(page, 'big.png', 'image/png', Buffer.concat([png(10, 10), Buffer.alloc(1024 * 1024)]));
  await expect(alert).toHaveText('Plik ma ponad 1 MB. Wybierz mniejszy.');
  expect(await logoUrl()).toBeNull();
});

test('the sign-in mail shows the uploaded logo and the shop name', async ({ page, baseURL }) => {
  await openShop(page);
  await choose(page, 'logo.png', 'image/png', png(300, 300));
  await expect.poll(logoUrl).not.toBeNull();

  const email = `shop-logo-mail-${Date.now()}@example.com`;
  await supabaseAdmin.auth.admin.createUser({ email, email_confirm: true });
  const sent = await page.request.post('/api/auth/magic-link', { data: { email, flow: 'login', locale: 'pl', captchaToken: 'XXXX.DUMMY.TOKEN.XXXX' }, headers: { origin: baseURL! } });
  expect(sent.ok(), await sent.text()).toBe(true);
  const mail = await getMessage((await waitForEmail(email)).ID);
  expect(mail.HTML).toMatch(/<h1[^>]*>Kursy Ani<\/h1>/);
  expect(mail.HTML).toContain('automatycznie przez sklep Kursy Ani.');
  const src = new URL(mail.HTML.match(/<img src="([^"]+)"/)![1]);
  expect(src.pathname).toBe('/auth-email-logo.png');
  const picture = await page.request.get(src.pathname);
  expect(picture.headers()['content-type']).toBe('image/png');
  expect((await picture.body()).readUInt32BE(16)).toBe(256);
  const { data } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
  await supabaseAdmin.auth.admin.deleteUser(data.users.find(user => user.email === email)!.id);
});
