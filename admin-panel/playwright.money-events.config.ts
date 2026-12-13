/** Provider-backed HTTP acceptance; no browser fixture or device project is used.
 * The application server already loads tests/helpers/test-dns.cjs, which honours TEST_DNS_SERVERS. */
import { defineConfig } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  testMatch: '**/money-access-events.http.ts',
  fullyParallel: false,
  workers: 1,
  projects: [{ name: 'http' }],
});
