/**
 * Runs before `next build`. With HOSTNAME=127.0.0.1, Next.js keeps that address in the request URL
 * while Proxy sees it as `localhost`, so every locale rewrite is sent back to the server over the
 * network (500 behind HTTPS, redirect loop behind HTTP). Listening stays on the chosen address.
 * https://github.com/vercel/next.js/issues/94745 — remove once a Next.js release includes a fix.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const file = createRequire(import.meta.url).resolve('next/dist/server/lib/router-utils/resolve-routes.js');
const original = "(0, _formathostname.formatHostname)(opts.hostname || 'localhost')";
const patched = `${original}.replace(/^(127(\\.\\d+){3}|\\[::1\\])$/, 'localhost')`;
const source = readFileSync(file, 'utf8');
if (!source.includes(patched)) {
  if (!source.includes(original)) throw new Error(`patch-next: the expected line is missing in ${file}`);
  writeFileSync(file, source.replace(original, patched));
}
