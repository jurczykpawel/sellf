import { z } from 'zod';
import type { UpdaterCompatibility, UpgradeCapability } from '@/lib/system/upgrade-runtime';
import type { UpdateFailure, UpdateFailureDetails } from '@/lib/system/update-failure';

const capability = z.looseObject({
  runtime: z.enum(['pm2', 'systemd', 'docker', 'compose', 'coolify', 'vercel', 'netlify', 'manual']),
  mode: z.enum(['in-place', 'manual']),
}) satisfies z.ZodType<UpgradeCapability>;
const active = z.looseObject({ active: z.number() });

export const systemStatusResponse = z.looseObject({
  upgrade: capability, status: z.enum(['healthy', 'degraded']), timestamp: z.string(),
  version: z.looseObject({ api: z.string(), service: z.string(), build: z.string() }),
  environment: z.string(),
  database: z.looseObject({ connected: z.boolean(), error: z.string().nullable() }),
  counts: z.looseObject({
    products: active.extend({ total: z.number() }), users: z.looseObject({ total: z.number() }),
    transactions: z.looseObject({ total: z.number(), completed: z.number() }),
    refund_requests: z.looseObject({ pending: z.number() }), webhooks: active, coupons: active, api_keys: active,
  }),
  features: z.looseObject({ stripe_enabled: z.boolean(), webhooks_enabled: z.boolean(), api_keys_enabled: z.boolean() }),
});

const details = z.looseObject({
  log_file: z.string(), http_status: z.number(), github_message: z.string(), retry_at: z.string(),
  asset: z.string(), installed_version: z.string(), migration: z.string(), cause: z.string(), maintenance_file: z.string(),
}).partial() satisfies z.ZodType<UpdateFailureDetails>;
const failure = z.looseObject({ code: z.string(), details }) satisfies z.ZodType<UpdateFailure>;
const updater = z.looseObject({
  version: z.number(), min_updater_version: z.number().optional(), compatible: z.boolean(),
  reason: z.enum(['too_old', 'verification_failed']).optional(), message: z.string().optional(), failure: failure.optional(),
}) satisfies z.ZodType<UpdaterCompatibility>;

export const updateCheckResponse = z.looseObject({
  upgrade: capability, updater: updater.optional(), current_version: z.string(), started_at: z.string(),
  latest_version: z.string(), update_available: z.boolean(), release_notes: z.string().nullable(),
  published_at: z.string().nullable(), release_url: z.string().nullable(), check_error: failure.optional(),
});

export const upgradeStatusResponse = failure.partial().extend({
  step: z.string(), progress: z.number(), message: z.string(), rollback: z.boolean().optional(), timestamp: z.string().optional(),
});
