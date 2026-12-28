'use client';
/**
 * Sections of the payment details dialog, read with one request per opening and again after an
 * action in the dialog changes the order.
 * @see src/lib/actions/payment-details.ts
 */
import { useCallback, useEffect, useState } from 'react';
import { getPaymentDetailSections } from '@/lib/actions/payment-details';
import type { PaymentDetailSections } from '@/lib/actions/payment-details';

const FAILED = { success: false, error: 'Payment details unavailable' } as const;
const FAILED_SECTIONS: PaymentDetailSections = { disputes: FAILED, event: FAILED, partners: FAILED, license: FAILED, attribution: FAILED };

export function usePaymentDetailSections(transactionId: string | null): { sections: PaymentDetailSections | null; reload: () => void } {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; sections: PaymentDetailSections } | null>(null);
  const key = transactionId ? `${transactionId}:${revision}` : null;
  useEffect(() => {
    if (!transactionId || !key) return;
    let active = true;
    getPaymentDetailSections(transactionId)
      .then(result => { if (active) setState({ key, sections: result.success && result.data ? result.data : FAILED_SECTIONS }); })
      .catch(() => { if (active) setState({ key, sections: FAILED_SECTIONS }); });
    return () => { active = false; };
  }, [transactionId, key]);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  // After a reload the previous sections stay on screen until the new ones arrive.
  const current = state && transactionId && state.key.startsWith(`${transactionId}:`) ? state.sections : null;
  return { sections: current, reload };
}
