/** The public product read is limited per minute. @see app/api/products/[id]/route.ts */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const checkRateLimit = vi.hoisted(() => vi.fn(async () => false));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

import { GET } from '@/app/api/products/[id]/route';

describe('public product read limit', () => {
  it('allows sixty requests in a window of one minute', async () => {
    const response = await GET(new NextRequest('http://localhost/api/products/x'), { params: Promise.resolve({ id: 'x' }) });

    expect(response.status).toBe(429);
    expect(checkRateLimit).toHaveBeenCalledWith('products_public', 60, 1);
  });
});
