/** Runtime-environment projection for the API dependency container. */
import type { ApiEnv } from '@docket/env/api';

import { env } from './env';

/**
 * Runtime configuration values derived from `@docket/env/api`.
 *
 * @remarks
 * Every key is optional with `undefined` stripped from its value type so callers and tests
 * can pass minimal overrides under `exactOptionalPropertyTypes`.
 */
export type AppRuntimeEnv = {
  readonly [K in keyof ApiEnv]?: Exclude<ApiEnv[K], undefined>;
};

/** Build the container runtime configuration from the validated API environment. */
export function toAppRuntimeEnv(): AppRuntimeEnv {
  const runtimeEnv: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && value !== '') {
      runtimeEnv[key] = value;
    }
  }
  return runtimeEnv;
}
