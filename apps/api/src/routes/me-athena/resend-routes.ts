/** Sending held-up personal Athena work to another of the owner's devices. */
import { AthenaSessionDetailOut, AthenaSessionResendBody } from '@docket/athena/agent-contract';
import { Hono } from 'hono';

import type { AppEnv } from '../../context';
import { created } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zJson, zParam } from '../../lib/validate';
import { idParam } from '../agent-session-helpers';
import { personalSessionMonitor } from '../session-monitor';

import { resendOnDevice } from './device-recovery';
import { personalDetail } from './queries';
import { requestOwner } from './shared';

/** The one route behind the device picker on held-up work. */
export const resendRoutes = new Hono<AppEnv>().post(
  '/sessions/:id/resends',
  apiDoc({
    status: 201,
    tag: 'Athena',
    summary: 'Send held-up Athena work to a device',
    response: AthenaSessionDetailOut,
    description:
      'Point Athena at one ready device and send work there that is waiting for its own device or was stopped by it. Returns the new run; the earlier one stays in the history, canceled if it was still waiting. Answers `lattice_unavailable` when the chosen device cannot take work now, and `conflict` when no device is holding the work up or it was already sent again.',
  }),
  zParam(idParam),
  zJson(AthenaSessionResendBody),
  async (c) => {
    const ownerUserId = requestOwner(c);
    const sessionId = await resendOnDevice({
      ownerUserId,
      sessionId: c.req.valid('param').id,
      deviceId: c.req.valid('json').deviceId,
    });
    return created(
      c,
      AthenaSessionDetailOut,
      await personalDetail(ownerUserId, sessionId),
      personalSessionMonitor(sessionId),
    );
  },
);
