/** Cloudflare Pages ignores Range and sends the whole file, so Chrome cannot seek in a film. Answer with the requested part. */
export async function partial(request, response) {
  const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('Range') ?? '') ?? [];
  const version = request.headers.get('If-Range');
  if (!from || response.status !== 200 || (version && version !== response.headers.get('ETag'))) return response;
  const body = await response.clone().arrayBuffer();
  const start = Number(from);
  const end = Math.min(to ? Number(to) : Infinity, body.byteLength - 1);
  if (start > end) return response;
  const headers = new Headers(response.headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Content-Range', `bytes ${start}-${end}/${body.byteLength}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(body.slice(start, end + 1), { status: 206, headers });
}

export const onRequestGet = async ({ request, env }) => partial(request, await env.ASSETS.fetch(request));
