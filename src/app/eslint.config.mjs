// ESLint for Dixi: `npm run lint`. It looks for mistakes (a name that does not exist, a key written twice, a value nobody uses),
// not for style: there are no formatting rules here, on purpose. The TypeScript files, which is all of the app, are not read here:
// the compiler reports the same mistakes in them (tsconfig*.json). What is left: tests, dixi.mjs and the build.
import js from '@eslint/js';
import globals from 'globals';

const UNUSED = { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true };

export default [
  { ignores: ['node_modules/', 'brand/', 'chart-library/code/', 'chart-library/data/', '**/*.min.js'] },
  js.configs.recommended,
  {
    rules: {
      'no-unused-vars': ['error', UNUSED],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Matters of taste, or wanted here (file names and texts are cleaned of control characters).
      'no-control-regex': 'off',
      'no-useless-assignment': 'off',
      'no-useless-escape': 'off',
      'preserve-caught-error': 'off',
    },
  },
  { files: ['**/*.js'], languageOptions: { sourceType: 'commonjs', ecmaVersion: 2024, globals: globals.node } },
  { files: ['**/*.mjs'], languageOptions: { sourceType: 'module', ecmaVersion: 2024, globals: globals.node } },
];
