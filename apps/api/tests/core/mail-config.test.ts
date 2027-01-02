import { assertReplyableSender, isNoReplyAddress, resolveMailSenders } from '@docket/mail';
import { describe, expect, it } from 'vitest';

import { productionVars } from '../../cloudflare.config';

describe('production mail configuration', () => {
  it('uses real, replyable role-based senders on clearthedocket.com', () => {
    const senders = resolveMailSenders({
      MAIL_FROM: productionVars.MAIL_FROM,
      MAIL_SUPPORT_FROM: productionVars.MAIL_SUPPORT_FROM,
      MAIL_SECURITY_FROM: productionVars.MAIL_SECURITY_FROM,
    });

    expect(senders).toEqual({
      default: 'Docket <hello@clearthedocket.com>',
      support: 'Docket Support <support@clearthedocket.com>',
      security: 'Docket Security <security@clearthedocket.com>',
    });

    for (const value of [
      productionVars.MAIL_FROM,
      productionVars.MAIL_SUPPORT_FROM,
      productionVars.MAIL_SECURITY_FROM,
      productionVars.SUPPORT_EMAIL,
    ]) {
      expect(isNoReplyAddress(value)).toBe(false);
      expect(assertReplyableSender(value)).toBe(value);
      expect(value).toContain('@clearthedocket.com');
    }
  });
});
