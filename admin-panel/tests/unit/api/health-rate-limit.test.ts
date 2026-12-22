/**
 * /api/health answers the container healthcheck and external uptime monitors from one address:
 * its limit must allow at least the healthcheck cadence declared in docker-compose.yml.
 * @see src/app/api/health/route.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const checkRateLimit = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit }));

import { GET } from '@/app/api/health/route';

describe('/api/health rate limit', () => {
  it('allows the docker healthcheck interval with room for an uptime monitor', async () => {
    const compose = fs.readFileSync(path.resolve(__dirname, '../../../../docker-compose.yml'), 'utf8');
    const intervalSeconds = Number(compose.match(/healthcheck:[\s\S]*?interval:\s*(\d+)s/)?.[1]);
    expect(intervalSeconds).toBeGreaterThan(0);

    expect((await GET()).status).toBe(200);
    const [action, maxRequests, windowMinutes] = checkRateLimit.mock.calls[0] as unknown as [string, number, number];
    expect(action).toBe('health');
    const perHour = (maxRequests / windowMinutes) * 60;
    // The healthcheck alone, plus a monitor polling every 30 s from the same address.
    expect(perHour).toBeGreaterThanOrEqual(3600 / intervalSeconds + 120);
  });
});
