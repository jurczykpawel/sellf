/** Open Graph images are drawn once per process. @see app/api/og */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const draw = vi.hoisted(() => ({ count: 0, fail: false }));
vi.mock('next/og', () => ({ ImageResponse: class extends Response {
  constructor(element: unknown) {
    const image = `png ${++draw.count} ${JSON.stringify(element).includes('platform fees') ? 'en' : 'other'}`;
    super(draw.fail ? new ReadableStream({ start: c => c.error(new Error('render failed')) }) : image, { headers: { 'Content-Type': 'image/png' } });
  }
} }));

const load = async () => ({
  home: (await import('@/app/api/og/route')).GET as (request: NextRequest) => Response | Promise<Response>,
  about: (await import('@/app/api/og/about/route')).GET,
});
const request = (query: string) => new NextRequest(`http://shop.example/api/og/about${query}`);
beforeEach(() => { vi.resetModules(); draw.count = 0; draw.fail = false; });

describe('Open Graph images', () => {
  it('draws once for simultaneous and later requests with any query', async () => {
    const { home, about } = await load();
    for (const route of [home, about]) {
      const before = draw.count;
      const answers = await Promise.all(['?x=1', '?x=2', ''].map(q => route(request(q))));
      answers.push(await route(request('?x=3')));
      const bodies = await Promise.all(answers.map(a => a.text()));
      expect(draw.count).toBe(before + 1);
      expect(new Set(bodies).size).toBe(1);
      expect(answers[3].headers.get('content-type')).toBe('image/png');
    }
  });

  it('keeps one image per locale', async () => {
    const { about } = await load();
    const en = await (await about(request('?locale=en'))).text();
    const pl = await (await about(request('?locale=pl'))).text();
    expect(en).not.toBe(pl);
    expect(await (await about(request('?locale=pl'))).text()).toBe(pl);
    expect(draw.count).toBe(2);
  });

  it('does not remember a failed drawing', async () => {
    const { about } = await load();
    draw.fail = true;
    await expect((async () => (await about(request(''))).text())()).rejects.toThrow();
    draw.fail = false;
    expect(await (await about(request(''))).text()).toBe('png 2 en');
  });
});
