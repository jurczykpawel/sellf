// @vitest-environment happy-dom
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { licenseOutlivesAccess } from '@/components/ProductFormModal/license-permanence';
import { LicenseSection } from '@/components/ProductFormModal/sections/LicenseSection';

vi.mock('next-intl', () => ({ useLocale: () => 'en' }));
afterEach(cleanup);

describe('licenseOutlivesAccess', () => {
  const base = { issue_license_on_purchase: true, auto_grant_duration_days: 30, license_duration_days: null };
  it('is true for time-limited access with a permanent license', () => expect(licenseOutlivesAccess(base)).toBe(true));
  it.each([
    { issue_license_on_purchase: false },
    { auto_grant_duration_days: null },
    { auto_grant_duration_days: 0 },
    { license_duration_days: 30 },
  ])('is false for %j', override => expect(licenseOutlivesAccess({ ...base, ...override })).toBe(false));
});

describe('LicenseSection permanent-license hint', () => {
  const render_ = (formData: Record<string, unknown>) => render(createElement(LicenseSection, {
    formData, setFormData: vi.fn(), t: (key: string) => key, hasLicenseIssuance: true,
  } as never));
  it('shows the hint when the license would outlive time-limited access', () => {
    render_({ issue_license_on_purchase: true, auto_grant_duration_days: 30, license_duration_days: null });
    expect(screen.getByRole('note').textContent).toBe('license.permanentWithLimitedAccess');
  });
  it('hides it when the license has its own duration', () => {
    render_({ issue_license_on_purchase: true, auto_grant_duration_days: 30, license_duration_days: 30 });
    expect(screen.queryByRole('note')).toBeNull();
  });
});
