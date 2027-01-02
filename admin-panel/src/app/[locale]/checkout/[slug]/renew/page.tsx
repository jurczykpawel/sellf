import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import ProductPurchasePage from '@/components/ProductPurchasePage';
import { expiredProduct } from '@/lib/access/expired';
import { createClient } from '@/lib/supabase/server';
import { checkoutUrl, isSafeSlug } from '@/lib/utils/product-urls';

export const dynamic = 'force-dynamic';
export const metadata = { robots: 'noindex, nofollow' };

export default async function RenewPage({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  if (!isSafeSlug(slug) || slug.length > 100) notFound();
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) redirect(`/${locale}/login?redirect_to=${encodeURIComponent(checkoutUrl(slug, locale) + '/renew')}`);
  const result = await expiredProduct(slug, user.id);
  if (!result?.entry.offer) {
    const t = await getTranslations('accessRenewal');
    return <main className="mx-auto max-w-lg space-y-5 px-6 py-24 text-center text-sf-heading">
      <h1 className="text-xl font-bold">{t(result?.entry.reason === 'read_error' ? 'read_error' : 'unavailable')}</h1>
      <Link href={`/${locale}/my-products`} className="text-sf-accent underline">{t('back')}</Link>
    </main>;
  }
  return <ProductPurchasePage product={result.product} locale={locale} renewal={result.entry.offer} />;
}
