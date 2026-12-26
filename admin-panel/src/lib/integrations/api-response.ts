import { z } from 'zod';

export const savedIntegrationsResponse = z.looseObject({
  id: z.number(), updated_at: z.string(), changed_fields: z.array(z.string()),
  detected_consent_adapter: z.string().nullable(),
});
