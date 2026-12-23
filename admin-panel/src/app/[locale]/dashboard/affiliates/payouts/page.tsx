/** Manual payout screen. @see components/affiliates/PayoutScreen.tsx */
import { verifyAdminAccess } from '@/lib/auth-server';
import { getLocale } from 'next-intl/server';
import PayoutScreen from '@/components/affiliates/PayoutScreen';
export default async function Page() {
  await verifyAdminAccess();
  return <PayoutScreen locale={await getLocale() === 'pl' ? 'pl' : 'en'} />; }
