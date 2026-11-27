import { baseConfig } from '@docket/eslint-config';
export default [...baseConfig, { ignores: ['dist/**', 'public/appearance-init.js'] }];
