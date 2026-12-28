/** Server check of the form answers of a NEW order or license: the browser's rules plus the licensed domain. */
import { isSharedDomainSuffix } from '@/lib/license-keys/domain-match';
import { PREDEFINED_CUSTOM_FIELDS, validateCustomFieldValues } from '@/lib/validations/custom-checkout-fields';

export function validateOrderFieldValues(
  ...args: Parameters<typeof validateCustomFieldValues>
): ReturnType<typeof validateCustomFieldValues> {
  const result = validateCustomFieldValues(...args);
  const { id } = PREDEFINED_CUSTOM_FIELDS.license_domain;
  return result.ok && result.values[id] && isSharedDomainSuffix(result.values[id])
    ? { ok: false, errors: { [id]: 'shared_domain' } }
    : result;
}
