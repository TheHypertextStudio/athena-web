/**
 * Caller-owned Athena API mounted at `/v1/me/athena`.
 *
 * Thin composed entrypoint assembling the overview/chat, chapter, change-undo, SSE streaming,
 * session lifecycle, and proposal/decision sub-routers while preserving chained Hono RPC types.
 */
import { Hono } from 'hono';

import type { AppEnv } from '../context';

import { dispatchAthenaWork, interruptAthenaWork } from './agent-dispatch';
import { athenaChapterRoutes } from './me-athena-chapter-routes';
import meAthenaChanges from './me-athena-undo';
import { currentChat } from './me-athena/chat-helpers';
import { decisionRoutes } from './me-athena/decision-routes';
import { resendRoutes } from './me-athena/resend-routes';
import { overviewChatRoutes } from './me-athena/overview-chat-routes';
import { createSessionRoutes } from './me-athena/session-routes';
import { streamRoutes } from './me-athena/stream-routes';

/** Personal Athena routes; every handler derives ownership from the request session. */
const meAthena = new Hono<AppEnv>()
  .route('/', overviewChatRoutes)
  .route('/changes', meAthenaChanges)
  .route(
    '/chat/chapters',
    athenaChapterRoutes(async (owner) => (await currentChat(owner)).id),
  )
  .route('/', streamRoutes)
  .route('/', createSessionRoutes({ dispatchAthenaWork, interruptAthenaWork }))
  .route('/', resendRoutes)
  .route('/', decisionRoutes);

export default meAthena;
