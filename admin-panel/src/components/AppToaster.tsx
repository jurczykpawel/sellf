'use client';

/**
 * The app's single toast area. On a phone-width screen (sonner's mobile layout, under 600 px) toasts
 * open at the top: at the bottom they cover the buttons of a form such as the product editor (W368).
 * Wider screens keep bottom-right.
 *
 * @see src/app/[locale]/layout.tsx
 */

import { useSyncExternalStore } from 'react';
import { Toaster } from 'sonner';

const PHONE_QUERY = '(max-width: 599px)';

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export default function AppToaster() {
  const phone = useSyncExternalStore(subscribe, () => window.matchMedia(PHONE_QUERY).matches, () => false);
  return (
    <Toaster
      position={phone ? 'top-center' : 'bottom-right'}
      toastOptions={{
        classNames: {
          toast: 'bg-sf-raised border border-sf-border backdrop-blur-sm text-sf-heading',
          success: '!bg-sf-success-soft !border-sf-success/20 !text-sf-success',
          error: '!bg-sf-danger-soft !border-sf-danger/20 !text-sf-danger',
          warning: '!bg-sf-warning-soft !border-sf-warning/20 !text-sf-warning',
          info: '!bg-sf-accent-soft !border-sf-accent/20 !text-sf-accent',
          closeButton: '!bg-sf-raised !border-sf-border !text-sf-muted',
        },
      }}
    />
  );
}
