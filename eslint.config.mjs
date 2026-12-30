import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import prettier from 'eslint-plugin-prettier/recommended';

export default defineConfig(
  globalIgnores([
    '**/node_modules/**',
    'tmp/**',
    'dist/**',
    'release/**',
    'coverage/**',
    'backApp/test-output/**',
    'backApp/vendor-webview2/**',
    'public/materials/**',
    '**/*.min.*',
  ]),
  {
    files: ['**/*.{ts,js,mjs,cjs}'],
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.es2024 } },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-irregular-whitespace': ['error', { skipTemplates: true }],
      'prefer-const': ['error', { ignoreReadBeforeAssign: true }],
      'no-unused-vars': [
        'error',
        { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ['src/**/*', 'public/**/*', 'examples/**/*', 'test/**/*', 'scripts/**/*'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['*.mjs', '*.ts', 'scripts/**/*', 'test/**/*', 'cli/**/*', 'proof/**/*', 'assets/branding/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['src/extensions/sandbox.js'],
    languageOptions: { globals: { module: 'readonly', __projectionQuery: 'readonly' } },
  },
  {
    files: ['**/*.ts'],
    extends: [...tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          enableAutofixRemoval: { imports: true },
          args: 'none',
          caughtErrors: 'none',
          varsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  prettier,
  { files: ['**/*.{ts,js,mjs,cjs}'], rules: { curly: ['error', 'all'], 'one-var': ['error', 'never'] } },
);
