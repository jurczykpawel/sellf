import { verifyAdminAccess } from '@/lib/auth-server';
import VariantsPageContent from '@/components/VariantsPageContent';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Product Variants - Sellf Admin',
};

export default async function VariantsPage() {
  await verifyAdminAccess();
  return <VariantsPageContent />;
}
