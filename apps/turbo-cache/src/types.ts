/** Generated deployment bindings shared by authentication and the upstream protocol router. */
export type CacheEnv = Cloudflare.Env;

/** Hono context variables populated by Google identity verification. */
export interface CacheHonoVariables {
  cacheTeam: string;
}

/** Request-scoped namespace derived exclusively from a verified Google identity. */
export interface CacheHonoEnv {
  Bindings: CacheEnv;
  Variables: CacheHonoVariables;
}
