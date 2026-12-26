import { verifyAdminAccess } from '@/lib/auth-server';
import OrderBumpsPageContent from '@/components/OrderBumpsPageContent';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Order Bumps - Sellf Admin',
};

export default async function OrderBumpsPage() {
  await verifyAdminAccess();
  return <OrderBumpsPageContent />;
}