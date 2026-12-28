import { z } from 'zod';

/** POST /payments/{id}/invoice maps requestInvoice's viewUrl to view_url. */
export const invoiceResponse = z.looseObject({
  number: z.string().nullable(), view_url: z.string().nullable(),
});
