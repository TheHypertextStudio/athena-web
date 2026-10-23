import js from '@eslint/js';
export default [
  js.configs.recommended,
  {
    files: ['**/*.mjs'],
    languageOptions: {
      globals: {
        HTMLFieldSetElement: 'readonly',
        HTMLInputElement: 'readonly',
        document: 'readonly',
        window: 'readonly',
        localStorage: 'readonly',
        URL: 'readonly',
        console: 'readonly',
        process: 'readonly',
      },
    },
  },
  { ignores: ['dist/**'] },
];
