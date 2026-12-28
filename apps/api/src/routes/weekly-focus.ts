/** Person-owned weekly objectives and self-reported check-ins. */
import {
  AcceptWeeklyFocusInput,
  CheckInWeeklyObjectiveInput,
  SaveWeeklyFocusInput,
  WeeklyFocusOut,
} from '@docket/planning/weekly-focus-contract';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { AuthError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zQuery } from '../lib/validate';
import {
  acceptWeeklyFocus,
  checkInWeeklyObjective,
  readWeeklyFocus,
  saveWeeklyFocusDraft,
} from '../services/weekly-focus';

const WeekQuery = z.object({ weekStartDate: z.iso.date() });

/** Weekly focus routes. Every write checks both the person and the expected revision. */
const weeklyFocus = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({ tag: 'Scheduling', summary: 'Read weekly focus', response: WeeklyFocusOut }),
    zQuery(WeekQuery),
    async (c) => {
      const userId = c.get('session')?.user.id;
      if (!userId) throw new AuthError();
      const { weekStartDate } = c.req.valid('query');
      return ok(c, WeeklyFocusOut, await readWeeklyFocus(userId, weekStartDate));
    },
  )
  .put(
    '/draft',
    apiDoc({ tag: 'Scheduling', summary: 'Save weekly objectives', response: WeeklyFocusOut }),
    zJson(SaveWeeklyFocusInput),
    async (c) => {
      const userId = c.get('session')?.user.id;
      if (!userId) throw new AuthError();
      return ok(c, WeeklyFocusOut, await saveWeeklyFocusDraft(userId, c.req.valid('json')));
    },
  )
  .post(
    '/acceptances',
    apiDoc({ tag: 'Scheduling', summary: 'Accept weekly objectives', response: WeeklyFocusOut }),
    zJson(AcceptWeeklyFocusInput),
    async (c) => {
      const userId = c.get('session')?.user.id;
      if (!userId) throw new AuthError();
      return ok(c, WeeklyFocusOut, await acceptWeeklyFocus(userId, c.req.valid('json')));
    },
  )
  .put(
    '/check-in',
    apiDoc({
      tag: 'Scheduling',
      summary: 'Check in on a weekly objective',
      response: WeeklyFocusOut,
    }),
    zJson(CheckInWeeklyObjectiveInput),
    async (c) => {
      const userId = c.get('session')?.user.id;
      if (!userId) throw new AuthError();
      return ok(c, WeeklyFocusOut, await checkInWeeklyObjective(userId, c.req.valid('json')));
    },
  );

export default weeklyFocus;
