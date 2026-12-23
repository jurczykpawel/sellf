import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequestGet } from '../functions/assets/blog/[[path]].js';

const film = 'https://sellf.app/assets/blog/post/film-pl.mp4';
const ask = (headers, status = 200) =>
  onRequestGet({
    request: new Request(film, { headers }),
    env: { ASSETS: { fetch: async () => new Response(status === 200 ? '0123456789' : 'missing', { status, headers: { 'Content-Type': 'video/mp4', 'Content-Length': '10', ETag: '"a"' } }) } },
  });

for (const [range, body, contentRange] of [
  ['bytes=0-1', '01', 'bytes 0-1/10'],
  ['bytes=6-', '6789', 'bytes 6-9/10'],
  ['bytes=8-99', '89', 'bytes 8-9/10'],
])
  test(`a film answers ${range} with that part`, async () => {
    const res = await ask({ Range: range });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('Content-Range'), contentRange);
    assert.equal(res.headers.get('Content-Length'), String(body.length));
    assert.equal(res.headers.get('Content-Type'), 'video/mp4');
    assert.equal(await res.text(), body);
  });

for (const [name, headers, status] of [
  ['no range', {}, 200],
  ['a range past the end', { Range: 'bytes=10-' }, 200],
  ['a reversed range', { Range: 'bytes=5-2' }, 200],
  ['a changed file', { Range: 'bytes=0-1', 'If-Range': '"old"' }, 200],
  ['a missing film', { Range: 'bytes=0-1' }, 404],
])
  test(`${name} gets the whole response`, async () => {
    const res = await ask(headers, status);
    assert.equal(res.status, status);
    assert.equal(res.headers.get('Content-Range'), null);
    assert.equal(await res.text(), status === 200 ? '0123456789' : 'missing');
  });
