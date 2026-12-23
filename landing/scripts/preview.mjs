/** Local artifact preview with the generated Pages headers and real 404 status. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
const root = resolve(process.env.PREVIEW_DIR || 'dist');
const port = Number(process.env.PORT || 4404);
async function headers() {
  const policy = await readFile(resolve(root, '_headers'), 'utf8');
  const common = {};
  let global = false;
  for (const line of policy.split('\n')) {
    if (!line.startsWith(' ')) {
      global = line === '/*';
      continue;
    }
    if (global) {
      const i = line.indexOf(':');
      common[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  // Loopback HTTP has no TLS endpoint for upgraded asset requests.
  if (common['Content-Security-Policy']) {
    common['Content-Security-Policy'] = common['Content-Security-Policy']
      .split(';')
      .filter((directive) => directive.trim() !== 'upgrade-insecure-requests')
      .join(';');
  }
  return common;
}
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.avif': 'image/avif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith('/')) path += 'index.html';
    const target = resolve(root, `.${path}`);
    if (!target.startsWith(root + sep) || path.includes('_headers')) {
      res.writeHead(404);
      res.end();
      return;
    }
    let body;
    let status = 200;
    try {
      body = await readFile(target);
    } catch {
      body = await readFile(resolve(root, '404.html'));
      status = 404;
      path = '/404.html';
    }
    const type = {
      ...(await headers()),
      'Content-Type': mime[extname(path)] || 'application/octet-stream',
    };
    // Without byte ranges Chrome cannot seek in a film. Cloudflare Pages does not serve them, so films need another host.
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '') ?? [];
    if (status === 200 && from && Number(from) < body.length) {
      const end = Math.min(to ? Number(to) : Infinity, body.length - 1);
      res.writeHead(206, { ...type, 'Content-Range': `bytes ${from}-${end}/${body.length}` });
      res.end(body.subarray(Number(from), end + 1));
      return;
    }
    res.writeHead(status, type);
    res.end(body);
  } catch {
    res.writeHead(400);
    res.end();
  }
}).listen(port, '127.0.0.1', () =>
  console.log(`Sellf artifact: http://127.0.0.1:${port}`),
);
