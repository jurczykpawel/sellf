import { useTranslations } from 'next-intl'

const codes = [
  'INVALID_FORMAT', 'AUTHENTICATION_FAILED', 'PERMISSION_DENIED', 'RATE_LIMITED',
  'API_ERROR', 'DEMO_MODE', 'UNAUTHORIZED', 'CONFIGURATION_ERROR', 'DATABASE_ERROR',
  'VALIDATION_FAILED', 'PERMISSION_CHECK_FAILED', 'INVALID_INPUT', 'NOT_FOUND', 'MODE_MISMATCH',
] as const

export function useStripeActionError(): (code?: string) => string {
  const t = useTranslations('stripe.actionErrors')
  return code => t(codes.find(known => known === code) ?? 'UNKNOWN_ERROR')
}
