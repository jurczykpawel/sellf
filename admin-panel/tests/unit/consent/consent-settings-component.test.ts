/** "Consents" tab of the panel: without Pro the banner from your site is locked and links to Sellf Pro. */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import ConsentModeSettings from '@/components/integrations/ConsentModeSettings';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const input = (html: string, value: string) => html.match(/<input[^>]*>/g)!.find(tag => tag.includes(`value="${value}"`))!;
const render = (props: Partial<React.ComponentProps<typeof ConsentModeSettings>>, messages = pl) => renderToStaticMarkup(
  React.createElement(NextIntlClientProvider, { locale: 'pl', timeZone: 'UTC', messages, children: React.createElement(ConsentModeSettings, {
    provider: 'sellf', stored: null, hasPro: false, saved: true, sellfOptions: React.createElement('div', { id: 'sellf-options' }),
    onProvider: () => {}, onSettings: () => {}, ...props,
  }) }),
);

describe('consent mode settings', () => {
  it('without Pro: external option disabled, with the link and the reason', () => {
    const html = render({});
    expect(input(html, 'external')).toContain('disabled');
    expect(html).toContain('https://sellf.techskills.academy/checkout/sellf-pro');
    expect(html).toContain('Zobacz Sellf Pro');
    expect(html).not.toContain('<textarea');
  });

  it('running external mode after Pro lapsed: settings read-only, the Sellf banner stays selectable', () => {
    const html = render({ provider: 'external', stored: { adapter: 'cookiebot', snippet: [] } }, en);
    expect(html).toMatch(/<textarea[^>]*disabled/);
    expect(input(html, 'sellf')).not.toContain('disabled');
  });

  it('with Pro: systems, code field, what changes; Cookiebot automatic blocking warns', () => {
    const snippet = [{ src: 'https://consent.cookiebot.com/uc.js', attrs: { async: '', 'data-blockingmode': 'auto' } }];
    const html = render({ provider: 'external', hasPro: true, stored: { adapter: 'auto', snippet } });
    for (const text of ['Wykryj sam', 'TrackStack', 'Cookiebot', 'CookieYes', 'OneTrust', 'Didomi', 'Klaro', 'Własne ciasteczko', 'Sprawdź na żywo', 'Co zmieni się w sklepie', 'data-blockingmode']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('data-detected="cookiebot"');
    expect(html).not.toContain('id="sellf-options"');
  });

  it('shows the <script> tag literally in the help and in the parser error', () => {
    for (const messages of [en, pl]) {
      const html = render({ provider: 'external', hasPro: true, stored: { adapter: 'auto', snippet: [] } }, messages);
      expect(html).toContain('&lt;script&gt;');
      for (const code of Object.keys(messages.integrations.consentMode.errors)) {
        const t = createTranslator({ locale: 'en', messages, namespace: 'integrations.consentMode.errors' });
        expect(t(code as 'element', { value: 'iframe' })).not.toContain('integrations.');
      }
    }
  });
});
