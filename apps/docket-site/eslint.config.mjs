import { baseConfig } from '@docket/eslint-config';
import astro from 'eslint-plugin-astro';

export default [
  ...baseConfig,
  ...astro.configs.recommended,
  {
    // astro check owns typechecking for .astro templates; astro-eslint-parser cannot use projectService.
    files: ['**/*.astro'],
    rules: {
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
    },
  },
  { ignores: ['dist/**', '.astro/**', '.cloudflare/**'] },
];
