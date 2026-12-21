/** robots.txt for this installation, Sitemap points to the shop's own /sitemap.xml. @see lib/seo/robots.ts */
import { renderRobotsTxt } from '@/lib/seo/robots';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  return new Response(renderRobotsTxt(), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
