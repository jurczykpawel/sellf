import { verifyAdminAccess } from '@/lib/auth-server';
import WebhookDeliveriesPageContent from '@/components/WebhookDeliveriesPageContent';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Webhook deliveries - Sellf Admin',
};

export default async function WebhookDeliveriesPage() {
  await verifyAdminAccess();
  return <WebhookDeliveriesPageContent />;
}
