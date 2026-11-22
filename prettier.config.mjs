import studio from '@thehypertextstudio/format-config/prettier';

export default {
  ...studio,
  plugins: [...(studio.plugins ?? []), 'prettier-plugin-tailwindcss'],
  overrides: [
    ...(studio.overrides ?? []),
    // The commit hook formats manifests with the plain `json` parser, while Prettier infers
    // `json-stringify` for package.json. The two disagree on short arrays, so align the check.
    { files: ['**/package.json'], options: { parser: 'json' } },
  ],
};
