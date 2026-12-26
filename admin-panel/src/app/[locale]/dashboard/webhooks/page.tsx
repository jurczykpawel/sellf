import { verifyAdminAccess } from '@/lib/auth-server';
import WebhooksPageContent from '@/components/WebhooksPageContent';
import { hasFeature } from '@/lib/license/features';
import { resolveCurrentTier } from '@/lib/license/resolve';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Webhooks - Sellf Admin',
};

export default async function WebhooksPage() {
  await verifyAdminAccess();
  const tier = await resolveCurrentTier();
  const scopingLocked = !hasFeature(tier, 'webhook-product-scoping');
  const customizationLocked = !hasFeature(tier, 'webhook-payload-customization');
  return <WebhooksPageContent scopingLocked={scopingLocked} customizationLocked={customizationLocked} />;
}
