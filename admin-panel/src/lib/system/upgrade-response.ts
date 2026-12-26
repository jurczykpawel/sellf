import { z } from 'zod';

export const UpgradeStartResponse = z.object({
  status: z.literal('upgrading'),
  token: z.uuid(),
  log_file: z.string(),
  message: z.string(),
});

export type UpgradeStart = z.infer<typeof UpgradeStartResponse>;
