import React from 'react';
import CustomPaymentForm from '@/app/[locale]/checkout/[slug]/components/CustomPaymentForm';
import { usePaymentDetails } from '@/hooks/usePaymentDetails';

type Props = Omit<React.ComponentProps<typeof CustomPaymentForm>, 'details'> & { collectInvoiceRecipient?: boolean };

export default function PaymentFormFixture({ collectInvoiceRecipient = false, ...props }: Props) {
  const details = usePaymentDetails(props.invoice, !!props.product.checkout_profile, collectInvoiceRecipient, props.product.product_type === 'subscription');
  return React.createElement(CustomPaymentForm, { ...props, details });
}
