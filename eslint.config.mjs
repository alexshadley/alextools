import js from '@eslint/js';
import ts from 'typescript-eslint';
import hooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default ts.config(
  { ignores: ['dist/**', 'extensions/*/dist/**', '.wrangler/**', 'infra/.terraform/**', '.next/**', 'next-env.d.ts'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.serviceworker, HTMLRewriter: 'readonly' } } },
  { files: ['app/**/*.tsx', 'app/**/*.ts'], plugins: { 'react-hooks': hooks }, rules: hooks.configs.recommended.rules },
  // Forked from Playwright; these rules are off so the code can stay close to upstream.
  {
    files: ['extensions/fetch-browser/**'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
      'no-empty': 'off',
      'no-empty-pattern': 'off',
    },
  },
);
