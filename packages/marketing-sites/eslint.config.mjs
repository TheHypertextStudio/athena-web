import js from '@eslint/js';
export default [
  js.configs.recommended,
  {
    files: ['**/*.mjs'],
    languageOptions: {
      // Page-side scripts name the browser globals they read in a `/* global */` comment, which the
      // repository lint also needs; listing them here too redeclares them.
      globals: {
        localStorage: 'readonly',
        URL: 'readonly',
        console: 'readonly',
        process: 'readonly',
      },
    },
  },
  { ignores: ['dist/**'] },
];
