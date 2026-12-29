'use client';

import { useState, useEffect } from 'react';
import { getMyShopConfig, updateShopConfig, type ShopConfig } from '@/lib/actions/shop-config';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import ShopLogoField from './ShopLogoField';

const CURRENCIES = [
 { code: 'USD', symbol: '$', name: 'US Dollar' },
 { code: 'EUR', symbol: '€', name: 'Euro' },
 { code: 'GBP', symbol: '£', name: 'British Pound' },
 { code: 'PLN', symbol: 'zł', name: 'Polish Złoty' },
 { code: 'JPY', symbol: '¥', name: 'Japanese Yen' },
 { code: 'CAD', symbol: 'C$', name: 'Canadian Dollar' },
 { code: 'AUD', symbol: 'A$', name: 'Australian Dollar' },
];

export default function ShopSettings() {
 const t = useTranslations('settings.shop');
 const [loading, setLoading] = useState(true);
 const [saving, setSaving] = useState(false);

 const [logo, setLogo] = useState<{ url: string | null; name: string }>({ url: null, name: '' });

  const [formData, setFormData] = useState({
 default_currency: 'USD',
 shop_name: '',
 contact_email: '',
 country: '',
 });

 useEffect(() => {
 let cancelled = false;
 async function loadConfig() {
 try {
 const data = await getMyShopConfig();
 if (cancelled) return;
 if (data) {
          setLogo({ url: data.logo_url ?? null, name: data.shop_name });
 setFormData({
 default_currency: data.default_currency,
 shop_name: data.shop_name,
 contact_email: data.contact_email || '',
 country: data.country || '',
 });
 }
 } catch (error) {
 if (cancelled) return;
 console.error('Failed to load shop config:', error);
 } finally {
 if (!cancelled) setLoading(false);
 }
 }
 loadConfig();
 return () => { cancelled = true; };
 }, []);

 const handleSubmit = async (e: React.FormEvent) => {
 e.preventDefault();
 setSaving(true);

 try {
 const updates: Partial<ShopConfig> = {
 default_currency: formData.default_currency,
 shop_name: formData.shop_name,
 contact_email: formData.contact_email || null,
 country: formData.country || null,
 };

 const success = await updateShopConfig(updates);

 if (success) {
 toast.success(t('saveSuccess'));
 } else {
 toast.error(t('saveError'));
 }
 } catch (error) {
 console.error('Error saving settings:', error);
 toast.error(t('saveError'));
 } finally {
 setSaving(false);
 }
 };

 if (loading) {
 return (
 <div className="bg-sf-base border-2 border-sf-border-medium p-6">
 <div className="animate-pulse space-y-4">
 <div className="h-4 bg-sf-raised w-1/4"></div>
 <div className="h-10 bg-sf-raised"></div>
 <div className="h-10 bg-sf-raised"></div>
 </div>
 </div>
 );
 }

 return (
 <div className="bg-sf-base border-2 border-sf-border-medium p-6">
 <h2 className="text-xl font-semibold text-sf-heading mb-6">
 {t('title')}
 </h2>

 <form onSubmit={handleSubmit} className="space-y-6">
 {/* Shop Name */}
 <div>
 <label htmlFor="shop-name" className="block text-sm font-medium text-sf-body mb-2">
 {t('shopName')}
 </label>
 <input
 id="shop-name"
 type="text"
 value={formData.shop_name}
 onChange={(e) => setFormData({ ...formData, shop_name: e.target.value })}
 className="w-full px-4 py-2 border-2 border-sf-border-medium bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent focus:border-transparent"
 placeholder={t('shopNamePlaceholder')}
 required
 />
 </div>

 <ShopLogoField initialUrl={logo.url} shopName={formData.shop_name || logo.name} />

        {/* Default Currency */}
 <div>
 <label htmlFor="shop-currency" className="block text-sm font-medium text-sf-body mb-2">
 {t('defaultCurrency')}
 <span className="block text-xs text-sf-muted font-normal mt-1">
 {t('defaultCurrencyHelp')}
 </span>
 </label>
 <select
 id="shop-currency"
 value={formData.default_currency}
 onChange={(e) => setFormData({ ...formData, default_currency: e.target.value })}
 className="w-full px-4 py-2 border-2 border-sf-border-medium bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent focus:border-transparent"
 >
 {CURRENCIES.map((currency) => (
 <option key={currency.code} value={currency.code}>
 {currency.symbol} {currency.code} - {currency.name}
 </option>
 ))}
 </select>
 </div>

 {/* Contact Email */}
 <div>
 <label htmlFor="shop-contact-email" className="block text-sm font-medium text-sf-body mb-2">
 {t('contactEmail')}
 </label>
 <input
 id="shop-contact-email"
 type="email"
 value={formData.contact_email}
 onChange={(e) => setFormData({ ...formData, contact_email: e.target.value })}
 className="w-full px-4 py-2 border-2 border-sf-border-medium bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent focus:border-transparent"
 placeholder={t('contactEmailPlaceholder')}
 />
 </div>

 {/* Shop Country */}
 <div>
 <label htmlFor="shop-country" className="block text-sm font-medium text-sf-body mb-2">
 {t('country')}
 <span className="block text-xs text-sf-muted font-normal mt-1">
 {t('countryHelp')}
 </span>
 </label>
 <select
 id="shop-country"
 value={formData.country}
 onChange={(e) => setFormData({ ...formData, country: e.target.value })}
 className="w-full px-4 py-2 border-2 border-sf-border-medium bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent focus:border-transparent"
 >
 <option value="">{t('countryPlaceholder')}</option>
 <option value="PL">Polska / Poland</option>
 <option value="DE">Deutschland / Germany</option>
 <option value="GB">United Kingdom</option>
 <option value="US">United States</option>
 <option value="FR">France</option>
 <option value="NL">Netherlands</option>
 <option value="CZ">Czech Republic</option>
 <option value="SK">Slovakia</option>
 <option value="AT">Austria</option>
 <option value="SE">Sweden</option>
 </select>
 </div>

 {/* Save Button */}
 <div className="flex justify-end">
 <button
 type="submit"
 disabled={saving}
 className="px-6 py-2 bg-sf-accent-bg hover:bg-sf-accent-hover text-white font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
 >
 {saving ? t('saving') : t('saveButton')}
 </button>
 </div>
 </form>
 </div>
 );
}
