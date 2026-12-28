import { verifyAdminAccess } from '@/lib/auth-server';
import RefundRequestsPageContent from '@/components/RefundRequestsPageContent';

export default async function RefundRequestsPage() {
  await verifyAdminAccess();
  return <RefundRequestsPageContent />;
}
