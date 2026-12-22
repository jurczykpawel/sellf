// @vitest-environment happy-dom
/**
 * A profile save refused for invalid fields names each field in the interface language, beside the
 * field, instead of "Error updating profile: Invalid fields" (W368, E3-B7).
 * @see src/components/ProfileForm.tsx
 * @see src/lib/actions/profile.ts
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('@/lib/actions/profile', () => ({ updateProfile: h.update }));
vi.mock('@/lib/gus/lookup', () => ({ lookupCompanyByNip: vi.fn() }));
import ProfileForm from '@/components/ProfileForm';
import { validateProfile } from '@/lib/validations/profile';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
afterEach(() => { cleanup(); h.update.mockReset(); });

it.each([['en', en], ['pl', pl]] as const)('shows each refused field beside its input (%s)', async (locale, messages) => {
  const input = { first_name: 'Anna', last_name: 'x'.repeat(101), tax_id: '12', zip_code: '1'.repeat(21) };
  const validation = validateProfile(input);
  h.update.mockResolvedValue({ error: 'Invalid fields', details: validation.errors });
  render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' }, createElement(ProfileForm, { initialData: input, userEmail: 'a@example.com' })));
  fireEvent.click(screen.getByRole('button', { name: messages.common.save }));
  const errors = messages.profile.fieldErrors;
  for (const [id, text] of [['profile-last-name', errors.last_name], ['profile-tax-id', errors.tax_id], ['profile-zip-code', errors.zip_code]] as const) {
    const field = document.getElementById(id)!;
    const error = await screen.findByText(text);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toContain(error.id);
  }
  expect(document.getElementById('profile-first-name')!.getAttribute('aria-invalid')).not.toBe('true');
  expect(screen.getByText(messages.profile.messages.fixFields)).toBeTruthy();
  expect(screen.queryByText(/Invalid fields/)).toBeNull();
});

it.each([['en', en], ['pl', pl]] as const)('names a too short tax ID once, in the interface language (%s) @J34', async (locale, messages) => {
  // REG rc.7: NIP "123" showed the translated message and the validator's English text side by side.
  const input = { first_name: 'Anna', tax_id: '123' };
  h.update.mockResolvedValue({ error: 'Invalid fields', details: validateProfile(input).errors });
  render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' }, createElement(ProfileForm, { initialData: input, userEmail: 'a@example.com' })));
  const field = document.getElementById('profile-tax-id')!;
  fireEvent.blur(field);
  expect((await screen.findByText(messages.profile.fieldErrors.tax_id)).id).toBe(field.getAttribute('aria-describedby'));
  fireEvent.click(screen.getByRole('button', { name: messages.common.save }));
  await screen.findByText(messages.profile.messages.fixFields);
  expect(screen.getAllByText(messages.profile.fieldErrors.tax_id)).toHaveLength(1);
  expect(screen.queryByText(/Invalid tax ID format/)).toBeNull();
});
