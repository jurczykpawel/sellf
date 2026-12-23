import { verifyAdminAccess } from '@/lib/auth-server';
import CouponsPageContent from '@/components/CouponsPageContent';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Coupons - Sellf Admin',
};

export default async function CouponsPage() {
  await verifyAdminAccess();
  return <CouponsPageContent />;
}