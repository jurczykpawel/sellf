import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/lib/supabase/server', () => ({ createPublicClient: vi.fn() }));
import { GET } from '@/app/robots.txt/route';

const BLOCKED = ['CCBot', 'GPTBot', 'ClaudeBot', 'Google-Extended', 'anthropic-ai', 'Meta-ExternalAgent', 'Bytespider', 'Amazonbot'];
const ALLOWED = ['OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot'];

describe('robots.txt of the instance', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('points Sitemap to this instance, never to sellf.app', async () => {
    vi.stubEnv('SITE_URL', 'https://shop.example');
    const res = await GET();
    const body = await res.text();
    expect(res.headers.get('Content-Type')).toContain('text/plain');
    expect(body).toContain('Sitemap: https://shop.example/sitemap.xml');
    expect(body).not.toContain('sellf.app');
  });

  it('keeps every crawler block and the Content-Signal line', async () => {
    const body = await (await GET()).text();
    expect(body).toContain('User-agent: *\nAllow: /\nContent-Signal: search=yes, ai-input=yes, ai-train=no');
    for (const bot of BLOCKED) expect(body).toContain(`User-agent: ${bot}\nDisallow: /`);
    for (const bot of ALLOWED) expect(body).toContain(`User-agent: ${bot}\nAllow: /`);
  });

  it('static public/robots.txt is gone (it would shadow the route)', () => {
    expect(() => readFileSync(join(process.cwd(), 'public/robots.txt'))).toThrow();
  });
});
