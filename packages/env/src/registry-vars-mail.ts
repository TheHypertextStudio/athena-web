import type { VarSpec } from './registry-types';
import { opsServer } from './slices';

/** Transactional and role-based mail sender environment variables. */
export const MAIL_VARS: readonly VarSpec[] = [
  {
    name: 'MAIL_FROM',
    slice: 'ops',
    scope: 'server',
    targets: ['api'],
    required: false,
    zod: opsServer.MAIL_FROM,
    where:
      'Default from-address for transactional email, e.g. "Docket <hello@clearthedocket.com>". ' +
      'Must be a real replyable address on a Docket-owned domain with SPF, DKIM, and DMARC published.',
  },
  {
    name: 'MAIL_SUPPORT_FROM',
    slice: 'ops',
    scope: 'server',
    targets: ['api'],
    required: false,
    zod: opsServer.MAIL_SUPPORT_FROM,
    where:
      'Replyable from-address for account-lifecycle and export emails, e.g. "Docket Support <support@clearthedocket.com>". Falls back to MAIL_FROM.',
  },
  {
    name: 'MAIL_SECURITY_FROM',
    slice: 'ops',
    scope: 'server',
    targets: ['api'],
    required: false,
    zod: opsServer.MAIL_SECURITY_FROM,
    where:
      'Replyable from-address for security notices, e.g. "Docket Security <security@clearthedocket.com>". Falls back to MAIL_FROM.',
  },
];
