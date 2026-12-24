/** license.reissued: what license.updated carries, the previous key id, and the new key at delivery only. */
import { describe, expect, it, vi } from 'vitest';
import { licenseShop, sql } from './shop';
import { runLicenseReissue } from '@/lib/license-keys/reissue';
import { revokeSellerLicenseKey } from '@/lib/actions/license-config';
import { runBusinessEvents } from '@/lib/services/business-events';
import { WebhookService } from '@/lib/services/webhook-service';
import { enrichBuyerWebhook } from '@/lib/webhooks/buyer-notifications';
import { EVENT_FEATURE_REQUIREMENTS } from '@/lib/license/features';
import { WEBHOOK_EVENTS } from '@/types/webhooks';
import { WEBHOOK_MOCK_PAYLOADS } from '@/lib/webhooks/mock-payloads';
import { validateEventTypes } from '@/lib/validations/webhook';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const shop = await licenseShop();

describe('license.reissued', () => {
  it('reaches the receiver with the new key and the previous key id', async () => {
    const leaked = await shop.ownKey();
    const old = await shop.issue({ domain: 'example.com' });
    const current = await shop.ownKey();
    await revokeSellerLicenseKey(leaked.kid, true);
    await runLicenseReissue(shop.client);
    const key = (await shop.row(old.id)).license_key;
    const stored = sql(`SELECT payload FROM public.business_events WHERE event_type='license.reissued' AND payload->'licenseRow'->>'id'='${old.id}';`);
    expect(stored).not.toContain(key.split('.')[1]);
    expect(stored).not.toContain(old.token.split('.')[1]);

    const trigger = vi.spyOn(WebhookService, 'trigger');
    // A run claims the 100 oldest events of the shared queue: put this one first.
    sql(`UPDATE public.business_events SET next_attempt_at='epoch' WHERE event_type='license.reissued' AND payload->'licenseRow'->>'id'='${old.id}';`);
    await runBusinessEvents(shop.client);
    const sent = trigger.mock.calls.filter(([event, data]) => event === 'license.reissued' && (data as { license: { id: string } }).license.id === old.id);
    trigger.mockRestore();
    expect(sent).toHaveLength(1);
    expect(sent[0][1]).toMatchObject({ previousKid: leaked.kid, license: { id: old.id, domain: 'example.com', revokedAt: null }, product: { slug: shop.first.slug } });
    const delivered = await enrichBuyerWebhook('license.reissued', sent[0][1], shop.client);
    expect(delivered).toMatchObject({ licenseKey: key, previousKid: leaked.kid, customer: { locale: 'en' } });
    expect(current.kid).not.toBe(leaked.kid);
  });

  it('is offered wherever license.updated is', () => {
    expect(EVENT_FEATURE_REQUIREMENTS['license.reissued']).toBe(EVENT_FEATURE_REQUIREMENTS['license.updated']);
    expect(WEBHOOK_EVENTS.map(event => event.value)).toContain('license.reissued');
    expect(WEBHOOK_MOCK_PAYLOADS['license.reissued']).toMatchObject({ licenseKey: expect.any(String), previousKid: expect.any(String) });
    expect(validateEventTypes(['license.reissued'])).toMatchObject({ valid: true });
    for (const messages of [en, pl]) expect(JSON.stringify(messages).match(/"license_reissued"/g)).toHaveLength(2);
  });
});
