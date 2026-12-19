/**
 * `@docket/api` — zod request validators built on `hono-openapi`'s `validator`.
 *
 * @remarks
 * These give full Hono RPC type inference (`c.req.valid('json')` is `z.infer<T>`)
 * AND feed the OpenAPI document: `hono-openapi`'s `validator` registers each schema as
 * the route's request body / query / path parameters when the spec is generated
 * (`openAPIRouteHandler` in {@link ./../openapi}). The inline failure hook routes
 * validation failures through the Problem error model — and we validate with the app's
 * own zod 4 (which `hono-openapi` 1.x reads via the Standard Schema interface).
 *
 * Request media types are policed separately, in {@link ./media-types} — Hono's route chain
 * takes one handler per position, so a validator cannot also carry a guard in front of itself.
 */
import { validator } from 'hono-openapi';
import { z } from 'zod';

import { ValidationError } from '../error';

/**
 * The global metadata registry, except that one root schema reads without its `id`.
 *
 * `hono-openapi` documents a query or path schema as one parameter per property, but when the
 * schema converts to a `$ref` it publishes only the first property. Zod converts a root schema
 * that carries `.meta({ id })` to a `$ref` into `$defs`, so a parameter schema converts with its
 * root id hidden. Nested schemas keep their ids and still share components.
 */
class RootIdHiddenRegistry extends z.core.$ZodRegistry<z.core.GlobalMeta> {
  constructor(private readonly root: z.core.$ZodType) {
    super();
  }

  override get(schema: z.core.$ZodType): z.core.GlobalMeta | undefined {
    const meta = z.globalRegistry.get(schema);
    if (schema !== this.root || meta?.id === undefined) return meta;
    const { id: _id, ...rest } = meta;
    return rest;
  }
}

/** `hono-openapi` options that document every property of a query or path schema. */
function parameterDocumentation(schema: z.ZodType) {
  return { options: { metadata: new RootIdHiddenRegistry(schema) } };
}

/** Validate the JSON body against `schema`; throws {@link ValidationError} on failure. */
export function zJson<T extends z.ZodType>(schema: T) {
  return validator('json', schema, (result) => {
    if (!result.success) throw new ValidationError(result.error);
  });
}

/** Validate the query string against `schema`; throws {@link ValidationError} on failure. */
export function zQuery<T extends z.ZodType>(schema: T) {
  return validator(
    'query',
    schema,
    (result) => {
      if (!result.success) throw new ValidationError(result.error);
    },
    parameterDocumentation(schema),
  );
}

/** Validate the multipart/form-data body against `schema`; throws {@link ValidationError} on failure. */
export function zForm<T extends z.ZodType>(schema: T) {
  return validator('form', schema, (result) => {
    if (!result.success) throw new ValidationError(result.error);
  });
}

/** Validate the path params against `schema`; throws {@link ValidationError} on failure. */
export function zParam<T extends z.ZodType>(schema: T) {
  return validator(
    'param',
    schema,
    (result) => {
      if (!result.success) throw new ValidationError(result.error);
    },
    parameterDocumentation(schema),
  );
}
