// @vitest-environment happy-dom
/**
 * Stripe key permission results in the panel: a probe Stripe did not answer is shown as
 * "could not check — try again", never as a missing permission; Write confirmations and a
 * validation result belong to one key; Settings warns about a restricted key that was not
 * checked against the current registry and names what a recheck found missing.
 *
 * @see src/components/stripe/steps/Step4EnterKey.tsx
 * @see src/components/settings/StripeSettings.tsx (StripeKeyPermissionCheck)
 */
import { createElement, useMemo, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PermissionStatus, ValidationResult, WizardState } from '@/types/stripe-config'

const validate = vi.hoisted(() => vi.fn())

vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }))
vi.mock('@/lib/actions/stripe-config', () => ({ validateStripeKey: validate, saveStripeConfig: vi.fn() }))
vi.mock('@/components/stripe/context/StripeConfigContext', () => ({
  useStripeConfig: () => {
    const [state, setState] = useState<WizardState>({
      currentStep: 4, mode: 'test', apiKey: '', validationStatus: 'idle', validationResult: null, isDirty: false,
    })
    // Stable setters, as in the real provider (useCallback): Step4's effects depend on them.
    const setters = useMemo(() => ({
      setApiKey: (apiKey: string) => setState(s => ({ ...s, apiKey })),
      setValidationStatus: (validationStatus: WizardState['validationStatus']) => setState(s => ({ ...s, validationStatus })),
      setValidationResult: (validationResult: ValidationResult | null) => setState(s => ({ ...s, validationResult })),
      nextStep: () => undefined,
      previousStep: () => undefined,
    }), [])
    return { state, ...setters }
  },
}))

import { Step4EnterKey } from '@/components/stripe/steps/Step4EnterKey'
import { StripeKeyPermissionCheck } from '@/components/settings/StripeSettings'
import { WRITE_PERMISSIONS_TO_CONFIRM } from '@/lib/stripe/key-permissions'

const KEY = 'rk_test_' + 'a'.repeat(40)
const status = (id: string, over: Partial<PermissionStatus> = {}): PermissionStatus => ({
  id, resource: id, stripePermission: id, operation: 'read', required: true, verified: false, ...over,
})
const validation = (over: Partial<NonNullable<ValidationResult['permissionVerification']>>): ValidationResult => {
  const permissionVerification = { allGranted: true, permissions: [], missingPermissions: [], uncheckedPermissions: [], ...over }
  return {
    isValid: permissionVerification.allGranted,
    formatValidation: { isValid: true, errors: [], detectedMode: 'test', detectedPrefix: 'rk_test_' },
    connectionTest: { success: true, accountId: 'acct_1' },
    permissionVerification,
  }
}

async function enterAndValidate(key: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: key } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'validateButton.validate' })) })
}

afterEach(() => { cleanup(); validate.mockReset() })

describe('Step4EnterKey', () => {
  it('shows a probe Stripe did not answer as "could not check", not as missing, and allows a retry', async () => {
    validate.mockResolvedValue({ success: true, data: validation({
      allGranted: false, uncheckedPermissions: [status('disputes', { checkFailed: true })],
    }) })
    render(createElement(Step4EnterKey))
    await enterAndValidate(KEY)
    expect(screen.getByTestId('stripe-permissions-unchecked').textContent).toContain('checkFailed.title')
    expect(screen.queryByTestId('stripe-permissions-missing')).toBeNull()
    const retry = screen.getByRole('button', { name: 'validateButton.validate' }) as HTMLButtonElement
    expect(retry.disabled).toBe(false)
  })

  it('names refused permissions as missing', async () => {
    validate.mockResolvedValue({ success: true, data: validation({ allGranted: false, missingPermissions: [status('Disputes')] }) })
    render(createElement(Step4EnterKey))
    await enterAndValidate(KEY)
    expect(screen.getByTestId('stripe-permissions-missing').textContent).toContain('Disputes')
    expect(screen.queryByTestId('stripe-permissions-unchecked')).toBeNull()
  })

  it('clears the Write confirmations and the result when the key changes', async () => {
    validate.mockResolvedValue({ success: true, data: validation({}) })
    render(createElement(Step4EnterKey))
    await enterAndValidate(KEY)
    const save = () => screen.getByRole('button', { name: /saveButton\.save/ }) as HTMLButtonElement
    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box)
    expect(save().disabled).toBe(false)

    await enterAndValidate('rk_test_' + 'b'.repeat(40))
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes).toHaveLength(WRITE_PERMISSIONS_TO_CONFIRM.length)
    expect(boxes.every(b => !b.checked)).toBe(true)
    expect(save().disabled).toBe(true)
  })
})

describe('StripeKeyPermissionCheck', () => {
  const t = ((key: string) => key) as never
  const props = { needsCheck: false, check: undefined, onCheck: vi.fn(), t, tp: t }

  it('warns only when the saved key needs a check, and rechecks on click', () => {
    const onCheck = vi.fn()
    const { rerender } = render(createElement(StripeKeyPermissionCheck, { ...props, needsCheck: true, onCheck }))
    expect(screen.getByRole('status').textContent).toContain('permissionCheck.title')
    fireEvent.click(screen.getByRole('button', { name: 'permissionCheck.button' }))
    expect(onCheck).toHaveBeenCalledOnce()
    rerender(createElement(StripeKeyPermissionCheck, props))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('names missing permissions and keeps "could not check" separate', () => {
    const result = {
      allGranted: false, permissions: [],
      missingPermissions: [status('Subscriptions')],
      uncheckedPermissions: [status('Invoices', { checkFailed: true })],
    }
    render(createElement(StripeKeyPermissionCheck, { ...props, needsCheck: true, check: { status: 'done', result } }))
    expect(screen.getByTestId('stripe-key-permissions-missing').textContent).toContain('Subscriptions')
    expect(screen.getByTestId('stripe-key-permissions-missing').textContent).not.toContain('Invoices')
    expect(screen.getByTestId('stripe-key-permissions-unchecked').textContent).toContain('Invoices')
  })

  it('reports a check that could not run', () => {
    render(createElement(StripeKeyPermissionCheck, { ...props, check: { status: 'failed' } }))
    expect(screen.getByText('permissionCheck.failed')).toBeTruthy()
  })
})
