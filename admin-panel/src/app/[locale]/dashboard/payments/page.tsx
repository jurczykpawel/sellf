import { verifyAdminAccess } from '@/lib/auth-server';
import PaymentsDashboard from '@/components/admin/PaymentsDashboard';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Payments - Sellf Admin',
};

export default async function PaymentsPage() {
  await verifyAdminAccess();
  return <PaymentsDashboard />;
}