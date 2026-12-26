import { z } from 'zod';

const key = z.looseObject({
  id: z.string(), name: z.string(), key_prefix: z.string(), scopes: z.array(z.string()),
  rate_limit_per_minute: z.number().nullable(), expires_at: z.string().nullable(), created_at: z.string(),
});
export const updatedKeyResponse = key.extend({
  is_active: z.boolean(), last_used_at: z.string().nullable(), usage_count: z.number(),
});
const listedKey = updatedKeyResponse.extend({
  rotation_grace_until: z.string().nullable(), revoked_at: z.string().nullable(),
  status: z.enum(['active', 'grace', 'inactive', 'expired', 'revoked']),
});
export const keyListResponse = z.array(listedKey);
export const keyDetailResponse = listedKey.extend({
  last_used_ip: z.string().nullable(), revoked_reason: z.string().nullable(),
});
export const revokedKeyResponse = key.pick({ id: true, name: true }).extend({
  revoked: z.literal(true), revoked_at: z.string(),
});
export const createdKeyResponse = key.extend({
  key: z.string().describe('Full API key, returned only once on creation or rotation. Save it now.'),
  warning: z.string(),
});
export const rotatedKeyResponse = z.looseObject({
  new_key: createdKeyResponse,
  old_key: z.looseObject({
    id: z.string(), deactivated: z.boolean(), grace_until: z.string().nullable(), message: z.string(),
  }),
  _warnings: z.array(z.string()).optional().describe('HTTP 207 only. The old key is still active.'),
});
