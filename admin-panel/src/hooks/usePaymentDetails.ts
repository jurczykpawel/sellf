import { useState } from 'react';
import { useInvoiceSection } from './useInvoiceSection';
import type { UseInvoiceDataReturn } from './useInvoiceData';

export function usePaymentDetails(invoice: UseInvoiceDataReturn, hasProfile: boolean, collectInvoiceRecipient: boolean, isSubscription: boolean) {
  const [showSupporterName, setShowSupporterName] = useState(false);
  // Invoice section of the standard checkout; a saved profile company opens it filled in.
  const invoiceSection = useInvoiceSection({
    // A subscription has no order row to keep a recipient on, so it never offers one.
    recipientEnabled: collectInvoiceRecipient && !isSubscription,
    prefill: !hasProfile && (invoice.nip || invoice.companyName)
      ? { taxId: invoice.nip, companyName: invoice.companyName, address: invoice.address, postalCode: invoice.postalCode, city: invoice.city, country: invoice.country }
      : null,
  });
  return { invoiceSection, showSupporterName, setShowSupporterName };
}
