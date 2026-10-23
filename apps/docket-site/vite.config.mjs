import { marketingConfig } from '@docket/marketing-sites/config';
import { cloudflare } from '@cloudflare/vite-plugin';
export default marketingConfig('docket', () => [cloudflare({ assetsOnly: true })]);
