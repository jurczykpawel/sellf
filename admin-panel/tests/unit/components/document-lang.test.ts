// @vitest-environment happy-dom
/**
 * E1-B6: the root layout renders `<html lang>` once; switching language from the menu is a
 * client navigation that never re-renders it, so the page kept announcing the old language.
 *
 * @see src/components/providers/DocumentLang.tsx
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
const intl = vi.hoisted(() => ({ locale: 'pl' }));
vi.mock('next-intl', () => ({ useLocale: () => intl.locale }));
import DocumentLang from '@/components/providers/DocumentLang';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { document.body.innerHTML = ''; document.documentElement.lang = ''; });

it('keeps <html lang> on the language the page is shown in after a client-side switch', async () => {
  document.documentElement.lang = 'pl';
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(DocumentLang)));
  expect(document.documentElement.lang).toBe('pl');
  intl.locale = 'en';
  await act(async () => root.render(createElement(DocumentLang)));
  expect(document.documentElement.lang).toBe('en');
  act(() => root.unmount());
});
