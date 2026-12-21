/** robots.txt rules shared by every instance; only the Sitemap line is per shop. @see app/robots.txt/route.ts */
import { getPublicBaseUrl } from '@/lib/utils/canonical-url';

// Content-Signal is not expressible in the Metadata API (app/robots.ts), hence a text route.
const RULES = `User-agent: *
Allow: /
Content-Signal: search=yes, ai-input=yes, ai-train=no

# Block training-only crawlers (no citations, no traffic back)
User-agent: CCBot
Disallow: /

User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /

User-agent: Google-Extended
Disallow: /

User-agent: anthropic-ai
Disallow: /

User-agent: Meta-ExternalAgent
Disallow: /

User-agent: Bytespider
Disallow: /

User-agent: Amazonbot
Disallow: /

# Allow real-time answer crawlers — they cite with links so we get traffic
User-agent: OAI-SearchBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Claude-SearchBot
Allow: /`;

export function renderRobotsTxt(baseUrl: string = getPublicBaseUrl()): string {
  return `${RULES}\n\nSitemap: ${baseUrl}/sitemap.xml\n`;
}
