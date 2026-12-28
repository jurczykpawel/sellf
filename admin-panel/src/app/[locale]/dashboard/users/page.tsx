import { verifyAdminAccess } from '@/lib/auth-server';
import UsersPageContent from '@/components/UsersPageContent';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Users - Sellf Admin',
};

export default async function UsersPage() {
  await verifyAdminAccess();
  return <UsersPageContent />;
}