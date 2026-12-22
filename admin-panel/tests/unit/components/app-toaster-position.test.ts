// @vitest-environment happy-dom
/**
 * On a phone-width screen toasts open at the top, so a refusal never covers the form buttons at the
 * bottom (product editor at 390 px, W368 / REG-R remark 3); wider screens keep bottom-right.
 * @see src/components/AppToaster.tsx
 */
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }));
vi.mock('sonner', () => ({ Toaster: (props: Record<string, unknown>) => { h.props.push(props); return null; } }));
import AppToaster from '@/components/AppToaster';
afterEach(() => { cleanup(); h.props.length = 0; vi.unstubAllGlobals(); });

function stubWidth(narrow: { value: boolean }) {
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() { return query.includes('max-width: 599px') && narrow.value; },
    media: query,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
  return () => listeners.forEach(listener => listener());
}

it('puts toasts at the top on a phone and bottom-right on a wider screen, following resizes', () => {
  const narrow = { value: true };
  const resize = stubWidth(narrow);
  render(createElement(AppToaster));
  expect(h.props.at(-1)?.position).toBe('top-center');
  narrow.value = false;
  act(() => resize());
  expect(h.props.at(-1)?.position).toBe('bottom-right');
});
