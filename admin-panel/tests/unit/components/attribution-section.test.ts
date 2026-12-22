// @vitest-environment happy-dom
/** Seller sees where an order came from in the payment details ("Źródło" box). */
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import pl from '@/messages/pl.json';
import en from '@/messages/en.json';

import AttributionSection from '@/components/admin/AttributionSection';
import type { PurchaseAttributionView } from '@/lib/attribution/report';

afterEach(cleanup);
const view = {
  channel: 'email', first_channel: 'paid_social', kind: 'payment', mode: 'stored', consent: 'analytics',
  last: { source: 'listmonk', medium: 'email', campaign: 'mail-05', content: 'cta-1', term: null, utm_id: null, referrer_host: null, landing_path: '/oferta', at: null },
  first: { source: 'facebook', medium: 'paid_social', campaign: 'jesien', content: null, term: null, utm_id: null, referrer_host: null, landing_path: '/', at: null },
  sessions_count: 3, first_seen_at: '2026-10-30T10:00:00Z', days_to_purchase: 4, click: null, device_class: 'mobile', country: 'PL',
  affiliate_member_id: null, recorded_at: '2026-11-03T10:00:00Z',
};

it('shows channel, last and first touch in Polish', async () => {
  render(React.createElement(NextIntlClientProvider, { locale: 'pl', messages: pl }, React.createElement(AttributionSection, { result: { success: true, data: view as unknown as PurchaseAttributionView } })));
  expect(await screen.findByRole('heading', {name:'Skąd przyszedł kupujący'})).toBeTruthy();
  expect(screen.getByText('E-mail')).toBeTruthy();
  expect(screen.getByText('listmonk')).toBeTruthy();
  expect(screen.getAllByText('Medium')).toHaveLength(2);
  expect(screen.getByText(/mail-05/)).toBeTruthy();
  expect(screen.getByText('facebook')).toBeTruthy();
  expect(screen.getByText('paid_social')).toBeTruthy();
});

it('says plainly when an order has no recorded source', async () => {
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(AttributionSection, { result: { success: true, data: null } })));
  expect(await screen.findByText('No source recorded for this order')).toBeTruthy();
});
