// @vitest-environment happy-dom
/**
 * Order pages (their address opens the order) and the panel load no tracking tool; shop pages do.
 */
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => state.pathname }));
vi.mock('next/script', () => ({ default: (props: { id?: string }) => createElement('script', { 'data-testid': props.id }) }));

import TrackingProvider from '@/components/TrackingProvider';
import { isUntrackedPath } from '@/lib/tracking/should-track';

const config = { gtm_container_id: 'GTM-TEST123', facebook_pixel_id: '1234567890', umami_website_id: '11111111-1111-4111-8111-111111111111' };
const track = vi.fn();

afterEach(() => { cleanup(); document.head.innerHTML = ''; track.mockReset(); });

function mount(pathname: string) {
  state.pathname = pathname;
  Object.assign(window, { umami: { track } });
  return render(createElement(TrackingProvider, { config }));
}
const loaded = () => ['gtm-script', 'fb-pixel'].filter(id => document.getElementById(id));

describe('pages without tracking', () => {
  it.each(['/order/1/transfer', '/pl/order/1/transfer', '/en/order/1/participants', '/dashboard', '/pl/dashboard/products', '/admin', '/pl/admin'])(
    '%s loads no GTM, Pixel or Umami', (path) => {
      const view = mount(path);
      expect(loaded()).toEqual([]);
      expect(view.queryByTestId('umami-script')).toBeNull();
      expect(track).not.toHaveBeenCalled();
    });

  it.each(['/p/course', '/pl/checkout/course', '/p/course/payment-status', '/p/order-form', '/pl/p/dashboard', '/p/admin'])(
    '%s is tracked', (path) => {
      expect(isUntrackedPath(path)).toBe(false);
      const view = mount(path);
      expect(loaded()).toEqual(['gtm-script', 'fb-pixel']);
      expect(view.queryByTestId('umami-script')).not.toBeNull();
    });
});
