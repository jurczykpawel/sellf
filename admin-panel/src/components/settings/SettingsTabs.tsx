'use client'

import { useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'next/navigation'
import { Store, CreditCard, FileText, Wrench, KeyRound } from 'lucide-react'
import { useTranslations } from 'next-intl'
import BankTransferSettings from '@/components/settings/BankTransferSettings'
import ManagedPaymentsSettings from '@/components/settings/ManagedPaymentsSettings'
import { MANAGED_PAYMENTS_UI_ENABLED } from '@/lib/orders/payment-mode'
import ForeignSalesSettings from '@/components/settings/ForeignSalesSettings'
import InvoicingSettings from '@/components/settings/InvoicingSettings'
import InvoiceRecipientSettings from '@/components/settings/InvoiceRecipientSettings'
import ShopSettings from './ShopSettings'
import BuyerEmailSettings from './BuyerEmailSettings'
import BrandingSettings from './BrandingSettings'
import CheckoutThemeSettings from './CheckoutThemeSettings'
import StripeSettings from './StripeSettings'
import StripeTaxSettings from './StripeTaxSettings'
import PaymentMethodSettingsWrapper from './PaymentMethodSettingsWrapper'
import LegalDocumentsSettings from './LegalDocumentsSettings'
import OmnibusSettings from './OmnibusSettings'
import AttributionSettings from './AttributionSettings'
import LicenseSettings from './LicenseSettings'
import LicenseKeysSettings from './LicenseKeysSettings'
import SystemUpdateSettings from './SystemUpdateSettings'
import MaintenanceSettings from './MaintenanceSettings'
import SecurityAuditSettings from './SecurityAuditSettings'
import { useConfig } from '@/components/providers/config-provider'
import { useAuth } from '@/contexts/AuthContext'

const FOREIGN_SALES_UI_ENABLED = true
type TabId = 'shop' | 'payments' | 'legal' | 'license' | 'system'

const TABS = [
  { id: 'shop' as TabId,        icon: Store,       labelKey: 'tabs.shop' },
  { id: 'payments' as TabId,    icon: CreditCard,  labelKey: 'tabs.payments' },
  { id: 'legal' as TabId,       icon: FileText,    labelKey: 'tabs.legal' },
  { id: 'license' as TabId,     icon: KeyRound,    labelKey: 'tabs.license' },
  { id: 'system' as TabId,      icon: Wrench,      labelKey: 'tabs.system' },
]

const noopSubscribe = () => () => {}

interface SettingsTabsProps {
  siteUrl: string
  initialCheckoutTheme?: string | null
  hasLicenseIssuance?: boolean
}

export default function SettingsTabs({ siteUrl, initialCheckoutTheme, hasLicenseIssuance }: SettingsTabsProps) {
  const interactive = useSyncExternalStore(noopSubscribe, () => true, () => false)
  const t = useTranslations('settings')
  const searchParams = useSearchParams()
  // useSearchParams resolves identically on server and client, so the initial tab matches SSR (no hydration mismatch).
  const requestedTab = TABS.find(({ id }) => id === searchParams.get('tab'))?.id
    ?? (searchParams.has('stripe_connected') || searchParams.has('connect_return') ? 'payments' : 'shop')
  const [active, setActive] = useState<TabId>(requestedTab)
  const requestedTutorial = searchParams.get('tutorial')
  const [previousRequest, setPreviousRequest] = useState({ tab: requestedTab, tutorial: requestedTutorial })
  if (previousRequest.tab !== requestedTab || previousRequest.tutorial !== requestedTutorial) {
    setPreviousRequest({ tab: requestedTab, tutorial: requestedTutorial })
    if (previousRequest.tab !== requestedTab || requestedTutorial) setActive(requestedTab)
  }
  const { demoMode } = useConfig()
  const { role } = useAuth()

  return (
    <div>
      {/* Tab bar */}
      <div className="border-b-2 border-sf-border-medium mb-8">
        <nav className="flex -mb-[2px] overflow-x-auto">
          {TABS.map(({ id, icon: Icon, labelKey }) => (
            <button
              key={id}
              disabled={!interactive}
              aria-pressed={active === id}
              onClick={() => setActive(id)}
              className={`flex items-center gap-2 px-5 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition-colors ${
                active === id
                  ? 'border-sf-accent text-sf-heading'
                  : 'border-transparent text-sf-muted hover:text-sf-body hover:border-sf-border-light'
              }`}
            >
              <Icon className="w-4 h-4 flex-shrink-0" />
              {t(labelKey)}
            </button>
          ))}
        </nav>
      </div>

      {/* Tab content */}
      <div className="space-y-8">
        {active === 'shop' && (
          <>
            <ShopSettings />
            <BuyerEmailSettings />
            <InvoicingSettings />
            <InvoiceRecipientSettings />
            {role === 'platform_admin' && <BrandingSettings />}
            <CheckoutThemeSettings initialTheme={initialCheckoutTheme} />
          </>
        )}

        {active === 'payments' && (
          <>
            {role === 'platform_admin' && <StripeSettings siteUrl={siteUrl} />}
            {role === 'platform_admin' && <StripeTaxSettings />}
            {role === 'platform_admin' && <PaymentMethodSettingsWrapper />}
            {FOREIGN_SALES_UI_ENABLED && role === 'platform_admin' && <ForeignSalesSettings />}
            {MANAGED_PAYMENTS_UI_ENABLED && role === 'platform_admin' && <ManagedPaymentsSettings />}
            <BankTransferSettings />
          </>
        )}

        {active === 'legal' && (
          <>
            <LegalDocumentsSettings />
            <OmnibusSettings />
            <AttributionSettings />
          </>
        )}

        {active === 'license' && (
          <>
            <LicenseSettings />
            <LicenseKeysSettings hasLicenseIssuance={hasLicenseIssuance} />
          </>
        )}

        {active === 'system' && (
          <>
            {role === 'platform_admin' && <MaintenanceSettings />}
            {role === 'platform_admin' && <SystemUpdateSettings />}
            {role === 'platform_admin' && !demoMode && <SecurityAuditSettings />}
          </>
        )}
      </div>
    </div>
  )
}
