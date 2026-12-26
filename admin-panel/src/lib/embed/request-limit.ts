import { checkRateLimit } from '@/lib/rate-limiting';

export async function limitEmbedRequest(action: 'embed_request' | 'captcha_request'): Promise<Response | null> {
  if (await checkRateLimit(action, 120, 1)) return null;
  return Response.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
}
