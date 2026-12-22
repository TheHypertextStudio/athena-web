import { defineWranglerConfig } from 'wrangler/experimental-config';

/** `cf` hands the Worker to the installed Wrangler, which reads its build settings from this file. */
export default defineWranglerConfig({
  assetsDirectory: '../.open-next/assets',
  types: { generate: false },
});
