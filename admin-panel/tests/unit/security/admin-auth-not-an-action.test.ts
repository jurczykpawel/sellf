/**
 * The admin wrappers take a function and hand it the service-role client, so they are server code only:
 * a `'use server'` directive would publish them as actions callable from the browser.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = join(__dirname, '../../../src');
const read = (path: string) => readFileSync(join(src, path), 'utf8');
const directive = (source: string) => source.replace(/^(\s*(\/\*[\s\S]*?\*\/|\/\/[^\n]*\n))*\s*/, '').match(/^'use (server|client)'/)?.[1];

describe('lib/actions/admin-auth', () => {
  it('is a server-only module, not a server action module', () => {
    const source = read('lib/actions/admin-auth.ts');
    expect(directive(source)).toBeUndefined();
    expect(source).toContain("import 'server-only';");
  });

  it('leaves the directive of the action modules that use it in place', () => {
    const users = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(file => /^lib[/\\]actions[/\\].*\.ts$/.test(file))
      .filter(file => /^import \{[^}]*\bwithAdmin(Auth|Client)\b[^}]*\} from '@\/lib\/actions\/admin-auth'/m.test(read(file)));
    expect(users.length).toBeGreaterThan(3);
    for (const file of users) expect(`${file}: ${directive(read(file))}`).toBe(`${file}: server`);
  });
});
