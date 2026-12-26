/** The legal engine's answer is read up to 2 MB. @see src/lib/legal/client.ts */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderDocument } from '@/lib/legal/client';

const body = {} as Parameters<typeof renderDocument>[1];
const answer = (bytes: number, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response('a'.repeat(bytes), { status })));
afterEach(() => vi.unstubAllGlobals());

describe('legal engine response size', () => {
  it('returns a 60 KB document', async () => {
    answer(60_000);
    const result = await renderDocument('https://legal.example', body);
    expect(result.ok && result.html.length).toBe(60_000);
  });

  it('keeps the error details of an ordinary refusal', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ errors: ['nip'] }, { status: 422 })));
    expect(await renderDocument('https://legal.example', body)).toEqual({ ok: false, status: 422, errors: ['nip'] });
  });

  it.each([200, 422])('fails the generation for a 3 MB answer with status %i', async status => {
    answer(3 * 1024 * 1024, status);
    expect((await renderDocument('https://legal.example', body)).ok).toBe(false);
  });
});
