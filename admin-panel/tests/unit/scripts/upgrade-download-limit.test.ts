/** A release download is cut at its limit, also when the server declares no length. @see scripts/upgrade.sh (github_get) */
import { execFile } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import http from 'http';
import { tmpdir } from 'os';
import path from 'path';
import { promisify } from 'util';
import { describe, expect, it } from 'vitest';

const source = readFileSync(path.resolve(__dirname, '../../../scripts/upgrade.sh'), 'utf8');
const githubGet = source.slice(source.indexOf('github_get() {'), source.indexOf('# Last value of a response header'));

// `ulimit -f` counts 512 or 1024 byte blocks depending on the shell, so the sizes stay far from 64 KB.
async function download(bytes: number) {
  const dir = mkdtempSync(path.join(tmpdir(), 'sellf-limit-'));
  const server = http.createServer((_q, res) => {
    res.writeHead(200); // no Content-Length: the body is sent in chunks
    for (let sent = 0; sent < bytes; sent += 1024) res.write(Buffer.alloc(1024, 'a'));
    res.end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  writeFileSync(path.join(dir, 'harness.sh'), `set -euo pipefail
log() { :; }
fail_unchanged() { echo "REFUSED $2"; exit 1; }
LOG_FILE="${dir}/log" GITHUB_HEADERS="${dir}/headers"
${githubGet}
github_get "http://127.0.0.1:${(server.address() as { port: number }).port}/file" "${dir}/out" 20
echo "STATUS $GITHUB_STATUS"
`);
  try {
    const run = await promisify(execFile)('bash', [path.join(dir, 'harness.sh')])
      .catch((error: { stdout: string }) => error);
    return { output: run.stdout, size: statSync(path.join(dir, 'out')).size };
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('upgrade.sh download limit', () => {
  it('refuses a response larger than the limit and keeps the file within it', async () => {
    const { output, size } = await download(2 * 1024 * 1024);
    expect(output).toMatch(/REFUSED .*larger than 64 KB/);
    expect(size).toBeLessThanOrEqual(64 * 1024);
  });

  it('accepts a response below the limit', async () => {
    const { output, size } = await download(4 * 1024);
    expect(output).toContain('STATUS 200');
    expect(size).toBe(4 * 1024);
  });
});
