import { expect, it } from 'vitest';
import config from '../../playwright.config';
import { APP_VERSION, baseVersion } from '@/lib/version';

it('gives the Playwright app offline metadata for the installed release', async () => {
  const servers = [config.webServer].flat();
  const url = servers.find(server => server?.env?.SITE_URL)?.env?.SELLF_UPDATE_CHECK_URL;
  expect(url).toMatch(/^data:application\/json,/);
  expect(await (await fetch(url!)).json()).toEqual({ tag_name: 'v' + baseVersion(APP_VERSION) });
});
