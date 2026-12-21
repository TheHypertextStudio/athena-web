import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer } from './static-server.ts';

const siteArg = process.argv[2];
const portArg = Number.parseInt(process.argv[3] ?? '', 10);
if ((siteArg !== 'athena' && siteArg !== 'docket') || !Number.isFinite(portArg)) {
  throw new Error('Usage: node scripts/serve-dist.ts <athena|docket> <port>');
}

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const root = resolve(repoRoot, `apps/${siteArg}-site/dist`);
const server = await startStaticServer(root, portArg);
console.log(`Serving ${siteArg} dist from ${root} on ${server.url}/`);
