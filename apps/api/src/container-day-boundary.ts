import { isRealValue } from '@docket/env';

import { createMcpDayBoundaryPort } from './services/boundary/mcp-adapter';
import { setDayBoundaryPort } from './services/boundary/registry';

/** Configure the process-wide MCP day-boundary extension adapter when an endpoint URL is set. */
export function configureDayBoundaryPort(url: string | undefined): void {
  if (!isRealValue(url)) return;
  setDayBoundaryPort(
    createMcpDayBoundaryPort({
      url,
      submitToolName: 'request_extension',
      statusToolName: 'request_status',
    }),
  );
}
