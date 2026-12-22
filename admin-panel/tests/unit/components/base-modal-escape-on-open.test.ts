// @vitest-environment happy-dom
/**
 * Escape pressed the moment a dialog appears reaches it. A dialog opened after an awaited load
 * (e.g. the product Duplicate editor) commits on a normal-priority render; a key press that
 * arrives before React's deferred effects run must still close it.
 *
 * @see src/components/ui/BaseModal.tsx
 */
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import BaseModal from '@/components/ui/BaseModal';
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

// Rendered outside act(): act() flushes effects with the commit and would hide the gap.
const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let previousActEnvironment: boolean | undefined;
beforeEach(() => { previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT; actEnvironment.IS_REACT_ACT_ENVIRONMENT = false; });
afterEach(() => { actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment; document.body.innerHTML = ''; });

it('handles Escape pressed as soon as the dialog is in the document', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const close = vi.fn();
  const pressed = new Promise<void>(resolve => {
    // Mutation records are delivered right after the commit, before deferred effects.
    const observer = new MutationObserver(() => {
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return;
      observer.disconnect();
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      resolve();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  root.render(createElement(BaseModal, { isOpen: true, onClose: close }, createElement('button', {}, 'Inside')));
  await pressed;
  expect(close).toHaveBeenCalledOnce();
  root.unmount();
});

it('handles Escape once the dialog has settled', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const close = vi.fn();
  root.render(createElement(BaseModal, { isOpen: true, onClose: close }, createElement('button', {}, 'Inside')));
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  await new Promise(resolve => setTimeout(resolve, 20));
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(close).toHaveBeenCalledOnce();
  root.unmount();
});
