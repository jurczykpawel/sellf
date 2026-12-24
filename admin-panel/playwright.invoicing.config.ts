/** Invoice acceptance uses a server-only fetch fixture. @see tests/helpers/fakturownia-mock.mjs */
import { defineConfig } from '@playwright/test';
import config from './playwright.config';

export default defineConfig({
  ...config,
  testMatch: '**/invoicing.spec.ts',
  workers: 1,
  webServer: (Array.isArray(config.webServer) ? config.webServer : []).map(server => {
    if (!server.command.includes('E2E_MODE=true')) return server;
    const command = server.command.replace('--max-old-space-size=8192', `--max-old-space-size=8192 --import=${process.cwd()}/tests/helpers/fakturownia-mock.mjs`);
    if (command === server.command) throw new Error('Invoice acceptance could not add the Fakturownia fixture to the app server');
    return { ...server, command };
  }),
});
