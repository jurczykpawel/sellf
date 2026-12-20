/** Login branding comes from the public shop settings. @see components/LoginPage.tsx */
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import LoginPage from '@/components/LoginPage';
import { getShopConfig } from '@/lib/actions/shop-config';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const [t, config] = await Promise.all([getTranslations({ locale, namespace: 'auth' }), getShopConfig()]);
  return { title: t('loginPageTitle', { shopName: config?.shop_name || 'Sellf' }) };
}

export default async function Page() {
  const config = await getShopConfig();
  return <LoginPage shopName={config?.shop_name || 'Sellf'} />;
}
