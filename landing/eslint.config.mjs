import astro from 'eslint-plugin-astro';
import tseslint from 'typescript-eslint';
export default [
  { ignores: ['dist/**', '.astro/**', 'node_modules/**', 'artifacts/**', 'public/vendor/**'] },
  ...tseslint.configs.recommended,
  ...astro.configs.recommended,
  {
    files: ['**/*.astro'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
];
