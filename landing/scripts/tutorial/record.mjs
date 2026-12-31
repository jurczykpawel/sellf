/** Drives the real panel and keeps what the film is made of: the screen before and after every action. */
import sharp from 'sharp';
import { waitForHydration } from '../../../admin-panel/tests/helpers/hydration.ts';
import { pion } from './pion.mjs';
import { fitTables } from './tables.mjs';
import { asLiveOrders } from '../../tutorials/skad-przychodza-kupujacy.mjs';

// Narrow enough to stay readable when the film is played on a phone.
export const viewport = pion ? { width: 450, height: 800 } : { width: 800, height: 450 };
export const scale = 2.4;
// The dev badge, toasts and the narrow-screen tab bar would cover what the step is about;
// the conversion badge quotes a figure that has no source.
const hidden = 'nextjs-portal,[data-sonner-toaster],nav.fixed.bottom-0,[data-testid="conversion-badge"]{display:none!important}';

export function recorder(page, { shotsDir, db, columns }) {
  let events = [];

  async function tidy() {
    await page.addStyleTag({ content: hidden });
    // Stripe's test-mode badge styles itself inline, so a stylesheet cannot hide it.
    await page.evaluate(() => {
      for (const frame of document.querySelectorAll('iframe[src*="elements-inner-easel"]'))
        frame.style.setProperty('visibility', 'hidden', 'important');
      // A developer's note where a configured shop shows its captcha.
      for (const note of document.querySelectorAll('div.text-xs'))
        if (note.textContent.trim() === 'No captcha provider configured') note.style.display = 'none';
    });
  }
  async function settle(ms = 500) {
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(ms);
    // An edit form opens behind a "Loading…" layer until its record arrives.
    const loading = page.locator('.fixed.inset-0 .animate-spin').first();
    if (await loading.isVisible()) {
      await loading.waitFor({ state: 'hidden', timeout: 60_000 });
      await page.waitForTimeout(ms);
    }
    await tidy();
  }
  /** React can swap the element for a new one while the page starts, and the helper would watch the old one forever: look it up again every 5 s. */
  async function hydrated(target) {
    for (let attempt = 0; attempt < 24; attempt++) {
      const done = waitForHydration(target).then(() => true);
      done.catch(() => {});
      if (await Promise.race([done, page.waitForTimeout(5000)])) return;
    }
    throw new Error(`never hydrated: ${target}`);
  }
  const screen = async () => {
    await tidy();
    const png = await page.screenshot({ animations: 'disabled', caret: 'initial' });
    const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    // The film reads bare pixels, so a picture of another size would come out as noise.
    if (info.width !== viewport.width * scale || info.height !== viewport.height * scale) throw new Error(`screen of ${info.width}×${info.height}, expected ${viewport.width * scale}×${viewport.height * scale}`);
    return data;
  };
  async function aim(target) {
    await target.first().waitFor({ state: 'visible', timeout: 60_000 });
    await target.first().evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.waitForTimeout(250);
    return target.first().boundingBox();
  }

  return {
    page,
    db,
    /** A guest pays with the Stripe test card; resolves on the page the shop sends the buyer to. */
    async buy(slug, { locale, pay, offer }) {
      await page.goto(`/${locale}/p/${slug}`, { timeout: 180_000 });
      const email = page.getByPlaceholder('you@example.com').first();
      await waitForHydration(email);
      await email.fill('anna@example.com');
      await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill('Anna Nowak');
      const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
      await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
      await card.locator('input[name="expiry"]').fill('12/34');
      await card.locator('input[name="cvc"]').fill('123');
      await page.getByRole('button', { name: pay }).click();
      await offer.waitFor({ state: 'visible', timeout: 120_000 });
      await settle(900);
    },
    async productId(slug) {
      const { data, error } = await db.from('products').select('id').eq('slug', slug).single();
      if (error) throw error;
      return data.id;
    },
    /** Cut to another address; `ready` is what has to be on it. */
    async go(path, ready) {
      // Vertical cut: purchases made on camera are test ones, and Payments would mark them and leave them out of the totals.
      if (pion && path.includes('/dashboard/payments') && !columns?.testBadge) await asLiveOrders(db);
      await page.goto(path, { timeout: 180_000 });
      // The dev server sometimes drops the page's stream ("Connection closed"); such a page never hydrates, so load it once more.
      const alive = ready.first().waitFor({ state: 'visible', timeout: 120_000 }).then(() => hydrated(ready)).then(() => true);
      if (!(await Promise.race([alive, page.waitForTimeout(60_000)]))) await page.reload({ timeout: 180_000 });
      await this.arrive(ready);
    },
    /** The same cut when something else led to the page, a link from a mail for one. */
    async arrive(ready) {
      await ready.first().waitFor({ state: 'visible', timeout: 120_000 });
      await hydrated(ready);
      if (pion && /\/dashboard\/(payments|products)/.test(page.url())) await fitTables(page, columns);
      await settle(900);
      // From the top when that shows the element, so the first frame (the cover) keeps the whole heading.
      await ready.first().evaluate((el) => {
        window.scrollTo(0, 0);
        if (el.getBoundingClientRect().bottom > window.innerHeight) el.scrollIntoView({ block: 'center', behavior: 'instant' });
      });
      await page.waitForTimeout(300);
      await tidy();
      events.push({ after: await screen() });
    },
    /** Camera on an element, no click. */
    async look(target) {
      const box = await aim(target);
      events.push({ after: await screen(), box });
    },
    /** The cursor travels to the element and `act` happens under it; `wide` pulls the camera back afterwards. */
    async click(target, { act = () => target.first().click(), wide = false } = {}) {
      const box = await aim(target);
      const before = await screen();
      await act();
      await settle();
      // Vertical cut: back to the buyer's end of the table, so the email and the new status stay whole.
      if (pion && page.url().includes('/dashboard/payments')) await page.evaluate(() => {
        for (const table of document.querySelectorAll('table')) for (let el = table; el; el = el.parentElement) el.scrollLeft = 0;
      });
      events.push({ before, after: await screen(), box, click: true, wide });
    },
    async select(target, value) {
      await this.click(target, { act: () => target.first().selectOption(value) });
    },
    async type(target, text) {
      const act = async () => {
        // At the left edge: a status icon can cover the middle of a narrow field.
        await target.first().click({ position: { x: 8, y: 8 } });
        await target.first().fill('');
      };
      await this.click(target, { act });
      const box = await target.first().boundingBox();
      for (let part = 1; part <= 4; part++) {
        await target.first().fill(text.slice(0, Math.ceil((text.length * part) / 4)));
        events.push({ after: await screen(), box, typing: true });
      }
    },
    /** A picture for the text: the rectangle around all `targets` with a margin of `pad`, on a screen tall enough for a whole dialog.
     *  A narrow `width` stacks the fields, so the text stays readable on a phone. */
    async shot(name, targets, pad = 16, width = viewport.width) {
      if (pion) return; // the pictures of the post come from the wide recording only
      await page.setViewportSize({ width, height: 1800 });
      await targets[0].first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);
      await tidy();
      const boxes = await Promise.all(targets.map((target) => target.first().boundingBox()));
      const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad);
      const y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
      const clip = { x, y, width: Math.min(width, Math.max(...boxes.map((b) => b.x + b.width)) + pad) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) + pad - y };
      const png = await page.screenshot({ clip, animations: 'disabled' });
      await sharp(png).resize({ width: 1440, withoutEnlargement: true }).webp({ quality: 86 }).toFile(`${shotsDir}/${name}.webp`);
      await page.setViewportSize(viewport);
    },
    take() {
      const step = events;
      events = [];
      return step;
    },
  };
}
