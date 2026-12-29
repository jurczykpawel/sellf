import { NextIntlClientProvider } from 'next-intl';
import { getMessages, setRequestLocale } from 'next-intl/server';
import AppToaster from '@/components/AppToaster';
import GuestDetailsNotice from '@/components/guest-details/GuestDetailsNotice';
import SessionExpiryNotice from '@/components/SessionExpiryNotice';
import { AuthProvider } from '@/contexts/AuthContext';
import { locales, Locale } from '@/lib/locales';
import { notFound } from 'next/navigation';
import LocalizedFormValidation from '@/components/providers/LocalizedFormValidation';
import DocumentLang from '@/components/providers/DocumentLang';
import WhitelabelProvider from '@/components/providers/whitelabel-provider';
import { loadThemeData } from '@/lib/theme-loader';
import { getShopConfig } from '@/lib/actions/shop-config';
import { ShopBrandingProvider } from '@/contexts/ShopBrandingContext';

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

export default async function LocaleLayout({
  children,
  params
}: Props) {
  const { locale } = await params;

  // Validate locale
  if (!locales.includes(locale as Locale)) {
    notFound();
  }

  // Enable static rendering by setting the locale
  setRequestLocale(locale);

  // Get messages for the locale
  const [messages, { theme, licenseValid }, shop] = await Promise.all([
    getMessages(),
    loadThemeData(),
    getShopConfig(),
  ]);

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <DocumentLang />
      <LocalizedFormValidation />
      <SessionExpiryNotice />
      <AuthProvider>
        <WhitelabelProvider theme={theme} licenseValid={licenseValid}>
          <div className="min-h-screen bg-sf-deep print:min-h-0">
            <ShopBrandingProvider value={shop && { shop_name: shop.shop_name, logo_url: shop.logo_url }}>
              {children}
            </ShopBrandingProvider>
          </div>
        </WhitelabelProvider>
        <AppToaster />
        <GuestDetailsNotice />
      </AuthProvider>
    </NextIntlClientProvider>
  );
}

// Generate static params for supported locales
export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}
