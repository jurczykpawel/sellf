import { z } from 'zod';

const nullableText = z.string().nullable();

export const accessResponse = z.looseObject({
  id: z.string(),
  product_id: z.string(),
  product_slug: z.string(),
  product_name: z.string(),
  product_price: z.number(),
  product_currency: z.string(),
  product_icon: nullableText,
  product_is_active: z.boolean(),
  granted_at: z.string(),
  expires_at: nullableText,
  duration_days: z.number().nullable(),
});

export const accessDetailResponse = accessResponse.extend({ user_id: z.string() });
export const updatedAccessResponse = accessDetailResponse.extend({
  license_warning: z.string().optional().describe('Returned when the license would change but the key lacks licenses:write.'),
});
export const revokedAccessResponse = z.looseObject({
  access_revoked: z.literal(true),
  license_warning: z.string().describe('The linked license was retained because the key lacks licenses:write.'),
});

export const userResponse = z.looseObject({
  id: z.string(),
  email: nullableText,
  created_at: nullableText,
  email_confirmed_at: nullableText,
  last_sign_in_at: nullableText,
  user_metadata: z.looseObject({
    full_name: z.unknown().optional(),
    avatar_url: z.unknown().optional(),
    name: z.unknown().optional(),
  }).nullable(),
  product_access: z.array(accessResponse.extend({ product_description: nullableText })),
  stats: z.looseObject({
    total_products: z.number(),
    total_value: z.number(),
    last_access_granted_at: nullableText,
    first_access_granted_at: nullableText,
  }),
});

// The list handler removes its cursor column, even when it doubles as a public field.
export const listedUserResponse = userResponse.extend({
  email: nullableText.optional().describe('Omitted when sorting by email.'),
  last_sign_in_at: nullableText.optional().describe('Omitted when sorting by last_sign_in_at.'),
  product_access: z.array(accessResponse),
});
