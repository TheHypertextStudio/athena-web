import { marketingConfig } from '@docket/marketing-sites/config';
import { cloudflare } from '@cloudflare/vite-plugin';
export default marketingConfig('athena', () => [cloudflare({ assetsOnly: true })]);
