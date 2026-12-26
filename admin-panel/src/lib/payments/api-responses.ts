import { z } from 'zod';

/** PATCH /payments/{id} returns the merged metadata from merge_order_metadata. */
export const metadataResponse = z.looseObject({
  id: z.string(), metadata: z.record(z.string(), z.unknown()), updated_at: z.string(),
});
