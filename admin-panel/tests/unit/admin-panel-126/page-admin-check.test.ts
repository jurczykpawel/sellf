/** Every dashboard page checks the administrator itself, before it does anything else. */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const root = path.resolve('src/app/[locale]/dashboard');
const pages = (readdirSync(root, { recursive: true }) as string[]).filter(file => path.basename(file) === 'page.tsx').sort();

/** The first statement of the default export, as source text. */
function firstStatement(file: string): string | undefined {
  const source = ts.createSourceFile(file, readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const page = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node)
    && !!node.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword));
  return page?.body?.statements[0]?.getText(source);
}

it('finds the dashboard pages', () => { expect(pages.length).toBeGreaterThan(15); });
it.each(pages)('%s starts with the administrator check', file => {
  expect(firstStatement(file)).toMatch(/^(const \w+ = )?await verifyAdminAccess\(\);?$/);
});
