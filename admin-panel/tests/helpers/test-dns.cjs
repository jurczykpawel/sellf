/**
 * DNS for test server processes (active only with E2E_MODE=true, loaded with --require).
 * Reserved names (RFC 2606/6761) are answered here, so saving a webhook to https://example.com/…
 * gets the same address check result on every machine, offline too:
 *   example.com / .net / .org and their subdomains → one public IPv4 address, no IPv6 records;
 *   *.invalid → not found.
 * The product's validation still runs in full on that answer. Every other name uses the system
 * resolver, or the comma-separated TEST_DNS_SERVERS when a runner sets them (receivers behind a
 * public tunnel), in which case dns.lookup goes through the same servers.
 * @see src/lib/validations/webhook.ts (validateWebhookUrlAsync)
 */
const dns = require('node:dns');
const promises = require('node:dns/promises');
const { isIP } = require('node:net');
const { syncBuiltinESMExports } = require('node:module');

// example.com's own public address (measured 2026-12-13); anything public works for the check.
const DOCUMENTATION_ADDRESS = '104.20.23.154';

function reserved(hostname) {
  const name = String(hostname).toLowerCase().replace(/\.$/, '');
  if (/(^|\.)example\.(com|net|org)$/.test(name)) return 'documentation';
  if (/(^|\.)invalid$/.test(name)) return 'invalid';
  return null;
}

function answer(family, resolve) {
  return async (hostname, ...rest) => {
    const kind = reserved(hostname);
    if (kind === 'documentation' && family === 4) return [DOCUMENTATION_ADDRESS];
    if (kind) {
      const code = kind === 'invalid' ? 'ENOTFOUND' : 'ENODATA';
      throw Object.assign(new Error(`query${family === 4 ? 'A' : 'AAAA'} ${code} ${hostname}`), { code, hostname });
    }
    return resolve(hostname, ...rest);
  };
}

if (process.env.E2E_MODE === 'true') {
  const servers = process.env.TEST_DNS_SERVERS ? process.env.TEST_DNS_SERVERS.split(',') : null;
  const resolver = new promises.Resolver();
  if (servers) { resolver.setServers(servers); dns.setServers(servers); promises.setServers(servers); }
  promises.resolve4 = answer(4, promises.resolve4.bind(promises));
  promises.resolve6 = answer(6, promises.resolve6.bind(promises));

  if (servers) {
    const resolve4 = answer(4, resolver.resolve4.bind(resolver));
    const resolve6 = answer(6, resolver.resolve6.bind(resolver));
    const original = dns.lookup.bind(dns);
    dns.lookup = (hostname, options, callback) => {
      if (typeof options === 'function') { callback = options; options = {}; }
      if (typeof options === 'number') options = { family: options };
      options ||= {};
      if (isIP(hostname) || hostname === 'localhost' || hostname.endsWith('.localhost')) return original(hostname, options, callback);
      const family = options.family === 6 ? 6 : 4;
      (family === 6 ? resolve6 : resolve4)(hostname).then(addresses => {
        const rows = addresses.map(address => ({ address, family }));
        if (options.all) callback(null, rows);
        else callback(null, rows[0].address, rows[0].family);
      }, error => callback(error));
    };
    promises.lookup = (hostname, options) => new Promise((resolve, reject) => dns.lookup(hostname, options, (error, address, family) => error ? reject(error) : resolve(Array.isArray(address) ? address : { address, family })));
  }
  syncBuiltinESMExports();
}
