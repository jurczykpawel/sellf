// @vitest-environment happy-dom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Overlay from '@/components/ui/RecordLoadingOverlay';
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
afterEach(cleanup);
it('keeps focus on backdrop press and cancels even with focus outside', () => {
  const onCancel = vi.fn();
  const { container } = render(createElement(Overlay, { onCancel }));
  expect(fireEvent.mouseDown(container.firstChild!)).toBe(false);
  expect(onCancel).not.toHaveBeenCalled();
  screen.getByRole('button').blur();
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(onCancel).toHaveBeenCalledOnce();
});
