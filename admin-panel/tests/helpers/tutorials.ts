import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { TUTORIALS } from '@/lib/tutorials/registry';
import { tourSelector } from '@/lib/tutorials/driver-steps';
import type { TutorialId } from '@/lib/tutorials/registry';
import { createTestAdmin, loginAsAdmin, supabaseAdmin } from './admin-auth';

type Steps = Record<string, { title: string; body: string; bodyAct?: string }>;
type Texts = Record<string, { name: string; steps: Steps }> & { mustAct: string };
const texts = JSON.parse(readFileSync(path.resolve(__dirname, '../../src/messages/pl.json'), 'utf8')).tutorials as Texts;
const BASE = process.env.PLAYWRIGHT_BASE_URL || `http://localhost:${process.env.PW_PORT || 3777}`;

export const stepText = (tutorial: string, key: string) => texts[tutorial].steps[key];
export const mustAct = texts.mustAct;
export const menuName = (tutorial: string) => texts[tutorial].name;
export const popover = (page: Page): Locator => page.locator('.driver-popover.sellf-tour');
export const popoverTitle = (page: Page): Locator => popover(page).locator('.driver-popover-title');

/**
 * How long a freshly opened tutorial screen may take on the E2E dev server. Admin screens read their data through
 * server actions, which Next.js dispatches one at a time per page (reads still queued by the previous screen come
 * first), and the tutorial's progress save waits in the same queue; a first visit also compiles the route.
 * Under two workers this measured over 10 s (W397), so waits for a screen, its first popover or a saved tutorial use this.
 */
export const SCREEN_READY_MS = 30_000;

/** Waits for the tutorial's screen (its first highlighted element) and then for its introduction popover. */
export async function expectTutorialIntro(page: Page, tutorial: TutorialId): Promise<void> {
  const target = TUTORIALS[tutorial].steps.find(step => 'target' in step);
  if (target && 'target' in target) await page.locator(tourSelector(target.target)).waitFor({ state: 'visible', timeout: SCREEN_READY_MS });
  await expect(popoverTitle(page)).toHaveText(stepText(tutorial, 'intro').title, { timeout: SCREEN_READY_MS });
}

/** A fresh administrator who has seen no tutorial; `autostart` opts the test server in to first-visit tutorials. */
export async function tutorialAdmin(page: Page, prefix: string, autostart = true) {
  const admin = await createTestAdmin(prefix);
  if (autostart) await page.context().addCookies([{ name: 'sellf_tutorial_autostart', value: 'on', url: BASE }]);
  await loginAsAdmin(page, admin.email, admin.password);
  const { data } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
  const userId = data.users.find(user => user.email === admin.email)!.id;
  return { ...admin, userId };
}

/** Records tutorials as already shown, so a test can watch another one start on the same screen. */
export async function markSeen(userId: string, ids: string[]): Promise<void> {
  const { error } = await supabaseAdmin.from('tutorial_progress').insert(ids.map(tutorial_id => ({ user_id: userId, tutorial_id })));
  if (error) throw error;
}

export async function seenTutorials(userId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin.from('tutorial_progress').select('tutorial_id').eq('user_id', userId);
  if (error) throw error;
  return (data ?? []).map(row => row.tutorial_id).sort();
}

/** Polls the user's saved tutorials until the queued progress save lands, e.g. `await pollSeen(id).toEqual(['licenses'])`. */
export function pollSeen(userId: string) {
  return expect.poll(() => seenTutorials(userId), { timeout: SCREEN_READY_MS });
}

/** Clicks Next through the given steps in order; the highlighted element of every step except the first must be on screen. A step listed in `acts` is a click prompt: the act replaces Next. The first step may still be waiting for its screen. */
export async function walk(page: Page, tutorial: string, keys: string[], acts: Record<string, () => Promise<void>> = {}): Promise<void> {
  for (const [index, key] of keys.entries()) {
    const text = stepText(tutorial, key);
    await expect(popoverTitle(page)).toHaveText(text.title, index === 0 ? { timeout: SCREEN_READY_MS } : {});
    await expect(popover(page).locator('.driver-popover-description')).toHaveText(acts[key] ? text.bodyAct! : text.body);
    if (index > 0) await expect(page.locator('.driver-active-element').first()).toBeInViewport();
    if (acts[key]) await acts[key]();
    else await popover(page).locator('.driver-popover-next-btn').click();
  }
  await expect(popover(page)).toHaveCount(0);
}
