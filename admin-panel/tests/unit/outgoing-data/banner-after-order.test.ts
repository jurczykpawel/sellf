// @vitest-environment happy-dom
/**
 * The order pages start no cookie banner. A client-side navigation from them to a shop page does, so a
 * buyer who already agreed is counted there without a reload.
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ pathname: '/', run: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => state.pathname }));
vi.mock('next/script', () => ({ default: () => null }));
vi.mock('vanilla-cookieconsent', () => ({ run: state.run }));
vi.mock('vanilla-cookieconsent/dist/cookieconsent.css', () => ({}));

import TrackingProvider from '@/components/TrackingProvider';

const config = { cookie_consent_enabled: true, facebook_pixel_id: '1234567890' };
function go(pathname: string) {
  state.pathname = pathname;
  window.happyDOM.setURL(`https://shop.example${pathname}`);
  return createElement(TrackingProvider, { config });
}
afterEach(() => { cleanup(); state.run.mockReset(); document.head.innerHTML = ''; document.body.innerHTML = ''; });

describe('cookie banner', () => {
  it('starts once when the buyer goes from an order page to a shop page', async () => {
    const view = render(go('/order/x'));
    expect(state.run).not.toHaveBeenCalled();
    view.rerender(go('/p/kurs'));
    await waitFor(() => expect(state.run).toHaveBeenCalledTimes(1));
    view.rerender(go('/p/other'));
    expect(state.run).toHaveBeenCalledTimes(1);
  });
});
