// @vitest-environment happy-dom
/**
 * Stripe key permission results in the panel: a probe Stripe did not answer is shown as
 * "could not check — try again", never as a missing permission; a key Stripe rejected is one
 * message; Write confirmations and a validation result belong to one key. The wizard and
 * Settings show the same review (StripeKeyPermissionReview) and send the ticked Write
 * permissions to the server, which verifies a restricted key only with all of them.
 *
 * @see src/components/stripe/StripeKeyPermissionReview.tsx
 * @see src/components/stripe/steps/Step4EnterKey.tsx
 * @see src/components/settings/StripeSettings.tsx (StripeKeyPermissionCheck)
 */
import { createElement, useMemo, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PermissionStatus, ValidationResult, WizardState } from '@/types/stripe-config'

const validate = vi.hoisted(() => vi.fn())
const save = vi.hoisted(() => vi.fn())

import en from '@/messages/en.json'
import pl from '@/messages/pl.json'

let messages = en.stripe.actionErrors
vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: (ns: string) => (key: string) =>
  ns === 'stripe.actionErrors' ? Reflect.get(messages, key) : key }))
vi.mock('@/lib/actions/stripe-config', () => ({ validateStripeKey: validate, saveStripeConfig: save }))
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
const REQUIRED_WRITES = WRITE_PERMISSIONS_TO_CONFIRM.filter(p => p.level === 'required').map(p => p.id)
const status = (id: string, over: Partial<PermissionStatus> = {}): PermissionStatus => ({
  id, resource: id, stripePermission: id, operation: 'read', required: true, verified: false, ...over,
})
const validation = (over: Partial<NonNullable<ValidationResult['permissionVerification']>>): ValidationResult => {
  const permissionVerification = {
    allGranted: true, permissions: [], missingPermissions: [], uncheckedPermissions: [], unconfirmedWrites: [], keyRejected: false, ...over,
  }
  return {
    isValid: permissionVerification.allGranted,
    formatValidation: { isValid: true, errors: [], detectedMode: 'test', detectedPrefix: 'rk_test_' },
    connectionTest: { success: true, accountId: 'acct_1' },
    permissionVerification,
  }
}

async function enterKey(key: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: key } })
}
async function clickValidate() {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'validateButton.validate' })) })
}
async function enterAndValidate(key: string) {
  await enterKey(key)
  await clickValidate()
}
const tickAllWrites = () => { for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box) }
const saveButton = () => screen.getByRole('button', { name: /saveButton\.save/ }) as HTMLButtonElement

afterEach(() => { messages = en.stripe.actionErrors; cleanup(); validate.mockReset(); save.mockReset() })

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

  it('sends the ticked Write permissions to validation and to save', async () => {
    validate.mockResolvedValue({ success: true, data: validation({}) })
    save.mockResolvedValue({ success: true, data: { id: 'c', mode: 'test' } })
    render(createElement(Step4EnterKey))
    await enterKey(KEY)
    tickAllWrites()
    await clickValidate()
    expect(validate.mock.calls[0][2]).toEqual(expect.arrayContaining(REQUIRED_WRITES))
    expect(saveButton().disabled).toBe(false)
    await act(async () => { fireEvent.click(saveButton()) })
    expect(save.mock.calls[0][0].confirmedWrites).toEqual(expect.arrayContaining(REQUIRED_WRITES))
  })

  it('needs a new validation after a Write tick changes', async () => {
    validate.mockResolvedValue({ success: true, data: validation({}) })
    render(createElement(Step4EnterKey))
    await enterKey(KEY)
    tickAllWrites()
    await clickValidate()
    expect(saveButton().disabled).toBe(false)
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    expect(saveButton().disabled).toBe(true)
  })

  it('names the Write permissions still to confirm when Read passed', async () => {
    validate.mockResolvedValue({ success: true, data: validation({ allGranted: false, unconfirmedWrites: ['payment_intents'] }) })
    render(createElement(Step4EnterKey))
    await enterAndValidate(KEY)
    expect(screen.getByTestId('stripe-write-unconfirmed').textContent).toContain('writeUnconfirmed')
    expect(saveButton().disabled).toBe(true)
  })

  it('clears the Write confirmations and the result when the key changes', async () => {
    validate.mockResolvedValue({ success: true, data: validation({}) })
    render(createElement(Step4EnterKey))
    await enterKey(KEY)
    tickAllWrites()
    await clickValidate()
    expect(saveButton().disabled).toBe(false)

    await enterAndValidate('rk_test_' + 'b'.repeat(40))
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes).toHaveLength(WRITE_PERMISSIONS_TO_CONFIRM.length)
    expect(boxes.every(b => !b.checked)).toBe(true)
  })

  it('shows no Write list for a secret key', async () => {
    render(createElement(Step4EnterKey))
    await enterKey('sk_test_' + 'a'.repeat(40))
    expect(screen.queryByTestId('stripe-write-confirm')).toBeNull()
  })
})

describe('StripeKeyPermissionCheck', () => {
  const t = ((key: string) => key) as never
  const props = { needsCheck: false, check: undefined, onCheck: vi.fn(), t }
  const none = { unconfirmedWrites: [], keyRejected: false }

  it('warns only when the saved key needs a check, and rechecks with the ticked Write permissions', () => {
    const onCheck = vi.fn()
    const { rerender } = render(createElement(StripeKeyPermissionCheck, { ...props, needsCheck: true, onCheck }))
    expect(screen.getByRole('status').textContent).toContain('permissionCheck.title')
    expect(screen.getAllByRole('checkbox')).toHaveLength(WRITE_PERMISSIONS_TO_CONFIRM.length)
    tickAllWrites()
    fireEvent.click(screen.getByRole('button', { name: 'permissionCheck.button' }))
    expect(onCheck).toHaveBeenCalledOnce()
    expect(onCheck.mock.calls[0][0]).toEqual(expect.arrayContaining(REQUIRED_WRITES))
    rerender(createElement(StripeKeyPermissionCheck, props))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('names missing permissions and keeps "could not check" separate', () => {
    const result = {
      allGranted: false, permissions: [], ...none,
      missingPermissions: [status('Subscriptions')],
      uncheckedPermissions: [status('Invoices', { checkFailed: true })],
    }
    render(createElement(StripeKeyPermissionCheck, { ...props, needsCheck: true, check: { status: 'done', result } }))
    expect(screen.getByTestId('stripe-permissions-missing').textContent).toContain('Subscriptions')
    expect(screen.getByTestId('stripe-permissions-missing').textContent).not.toContain('Invoices')
    expect(screen.getByTestId('stripe-permissions-unchecked').textContent).toContain('Invoices')
  })

  it('keeps Read-confirmed but Write-unconfirmed apart from success', () => {
    const result = { allGranted: false, permissions: [], missingPermissions: [], uncheckedPermissions: [], unconfirmedWrites: ['payment_intents'], keyRejected: false }
    render(createElement(StripeKeyPermissionCheck, { ...props, needsCheck: true, check: { status: 'done', result } }))
    expect(screen.getByTestId('stripe-write-unconfirmed')).toBeTruthy()
    expect(screen.queryByText('permissionCheck.granted')).toBeNull()
  })

  it('shows a rejected key once, not as permissions Stripe did not answer', () => {
    const result = { allGranted: false, permissions: [], missingPermissions: [], uncheckedPermissions: [], unconfirmedWrites: [], keyRejected: true }
    render(createElement(StripeKeyPermissionCheck, { ...props, needsCheck: true, check: { status: 'done', result } }))
    expect(screen.getByTestId('stripe-key-rejected').textContent).toContain('keyRejected')
    expect(screen.queryByTestId('stripe-permissions-unchecked')).toBeNull()
    expect(screen.queryByTestId('stripe-write-unconfirmed')).toBeNull()
  })

  it('reports a check that could not run', () => {
    render(createElement(StripeKeyPermissionCheck, { ...props, check: { status: 'failed' } }))
    expect(screen.getByText('permissionCheck.failed')).toBeTruthy()
  })
})

it.each([
  [pl, 'AUTHENTICATION_FAILED', 'Stripe nie przyjmuje tego klucza. Skopiuj go jeszcze raz z panelu Stripe.'],
  [en, 'AUTHENTICATION_FAILED', 'Stripe rejected this key. Copy it again from the Stripe Dashboard.'],
  [pl, 'NEW_CODE', 'Coś poszło nie tak. Spróbuj ponownie za chwilę.'],
] as const)('shows localized Stripe errors %#', async (catalog, errorCode, expected) => {
  messages = catalog.stripe.actionErrors
  validate.mockResolvedValue({ success: true, data: {
    isValid: false, formatValidation: { isValid: true, errors: [] },
    connectionTest: { success: false, errorCode, error: 'Invalid API key' },
  } })
  render(createElement(Step4EnterKey))
  await enterAndValidate(KEY)
  expect(screen.queryByText(expected)).toBeTruthy()
  expect(screen.queryByText('Invalid API key')).toBeNull()
})
