/** A shop bound to 127.0.0.1 behind a proxy must answer pages like one bound to 0.0.0.0. */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { get } from 'node:http';
import { test, expect } from '@playwright/test';

// A timed-out test skips `finally`, so the hook is what stops the servers.
const servers: ChildProcess[] = [];
test.afterEach(() => { servers.splice(0).forEach(server => server.kill('SIGTERM')); });

async function answers(hostname: string, port: number) {
  const entry = ['.next/standalone/server.js', '.next/standalone/admin-panel/server.js'].find(existsSync)!;
  const server = spawn(process.execPath, [entry], { env: { ...process.env, PORT: String(port), HOSTNAME: hostname }, stdio: 'ignore' });
  servers.push(server);
  const ask = (path: string, proto: string) => new Promise<string>((resolve, reject) => {
    const headers = { host: 'shop.example.com', 'x-forwarded-host': 'shop.example.com', 'x-forwarded-proto': proto };
    get({ host: '127.0.0.1', port, path, headers, timeout: 20000 }, res => {
      res.resume();
      resolve(`${proto} ${path} ${res.statusCode} ${String(res.headers.location ?? '').replace(String(port), 'PORT')}`);
    }).on('error', reject).on('timeout', () => resolve(`${proto} ${path} timeout`));
  });
  await expect.poll(() => ask('/api/health', 'http').catch(() => 'down'), { timeout: 30000 }).not.toBe('down');
  const result: string[] = [];
  for (const proto of ['http', 'https']) {
    for (const path of ['/', '/about', '/login', '/pl/login', '/checkout/x', '/dashboard']) result.push(await ask(path, proto));
  }
  return result;
}

test('pages answer the same on 127.0.0.1 as on 0.0.0.0', async () => {
  test.setTimeout(300000);
  const loopback = await answers('127.0.0.1', 3778);
  expect(loopback).toEqual(await answers('0.0.0.0', 3779));
  expect(loopback.filter(line => / (5\d\d|timeout)|localhost/.test(line))).toEqual([]);
});
