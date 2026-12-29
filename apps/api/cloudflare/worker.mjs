import { DurableObject } from 'cloudflare:workers';

import {
  PRIMARY_IDLE_TIMEOUT_MS,
  createContainerController,
  routeWithFailover,
} from './container-lifecycle.mjs';
import { MAIL_HOST } from './mail.mjs';

export { DocketMail } from './mail.mjs';

/** Durable Object managing the Node 24 Docket API container on Cloudflare Containers. */
export class DocketApiContainer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.controller = createContainerController({
      container: ctx.container,
      env,
      routeMail: () => this.routeMail(),
      keepWarm: (timeoutMs) => this.keepWarm(timeoutMs),
    });
    // A restarted Durable Object attaches to its running container with no mail route, timeout, or monitor set.
    if (ctx.container?.running) {
      void ctx.blockConcurrencyWhile(async () => {
        await this.routeMail();
        await this.keepWarm(PRIMARY_IDLE_TIMEOUT_MS);
        this.controller.attachMonitor();
      });
    }
  }

  /** Hand the container's mail requests to DocketMail. The API can serve without mail, so a refusal is only logged. */
  async routeMail() {
    try {
      await this.ctx.container.interceptOutboundHttp(MAIL_HOST, this.ctx.exports.DocketMail);
    } catch (error) {
      console.error('Could not route mail from the API container', error);
    }
  }

  /** Ask Cloudflare to keep the container between requests. Serving matters more, so a refusal is only logged. */
  async keepWarm(timeoutMs = PRIMARY_IDLE_TIMEOUT_MS) {
    try {
      await this.ctx.container.setInactivityTimeout(timeoutMs);
    } catch (error) {
      console.error('Could not set the API container idle timeout', error);
    }
  }

  /** Forward incoming HTTP traffic to the containerized Hono API server on port 8080. */
  async fetch(request) {
    return this.controller.handleRequest(request);
  }
}

/** Worker entrypoint routing production API traffic into primary with standby failover during rollouts. */
export default {
  async fetch(request, env) {
    return routeWithFailover(request, env);
  },
};
