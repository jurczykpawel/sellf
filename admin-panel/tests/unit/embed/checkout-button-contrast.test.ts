/**
 * REG-C BUG-C1: the embed's "Apply"/"Zastosuj", "Buy now"/"Kup teraz" and modal buttons were white on
 * #5b8def (3.23:1). White text on every filled embed button meets WCAG 1.4.3 (4.5:1).
 * @see src/app/embed/v1/checkout.js/route.ts
 */
import { expect, it, vi } from 'vitest';
import { GET } from '@/app/embed/v1/checkout.js/route';
import { contrastRatio } from '@/lib/themes/contrast';
vi.mock('@/lib/stripe/publishable-key', () => ({ getStripePublishableKey: () => 'pk_test_fixture' }));

it('keeps white button text at 4.5:1 or more on every filled embed button', async () => {
  const script = await (await GET()).text();
  const backgrounds = [...script.matchAll(/background:(#[0-9a-fA-F]{6});color:#fff/g)].map(match => match[1]);
  expect(backgrounds.length).toBeGreaterThanOrEqual(3);
  for (const background of backgrounds) expect(contrastRatio('#ffffff', background), background).toBeGreaterThanOrEqual(4.5);
});
