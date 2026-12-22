/** Time-limited access whose issued license has no expiry: the license stays valid after access ends. */
export function licenseOutlivesAccess(form: {
  issue_license_on_purchase?: boolean | null;
  auto_grant_duration_days?: number | null;
  license_duration_days?: number | null;
}): boolean {
  return Boolean(form.issue_license_on_purchase)
    && typeof form.auto_grant_duration_days === 'number' && form.auto_grant_duration_days > 0
    && !form.license_duration_days;
}
