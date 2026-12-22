/**
 * The address of a Library item in the web app.
 *
 * @remarks
 * An open side panel is part of the URL, as `?resource=`. That makes it linkable, and it is what
 * brings the panel back when someone expands it to the full page and then goes Back.
 */

/** One link or file in a workspace's Library. */
export interface ResourceRef {
  readonly orgId: string;
  readonly kind: 'attachment' | 'external_resource';
  readonly id: string;
}

/** The query parameter naming the item open in the side panel. */
export const RESOURCE_PARAM = 'resource';

function isResourceKind(value: string | undefined): value is ResourceRef['kind'] {
  return value === 'attachment' || value === 'external_resource';
}

/** Write an item as the value of {@link RESOURCE_PARAM}. */
export function formatResourceParam(ref: ResourceRef): string {
  return [ref.orgId, ref.kind, ref.id].join('.');
}

/** Read {@link RESOURCE_PARAM}, or null when it is absent or malformed. */
export function parseResourceParam(value: string | null): ResourceRef | null {
  const [orgId, kind, id, ...rest] = (value ?? '').split('.');
  if (!orgId || !id || rest.length > 0 || !isResourceKind(kind)) return null;
  return { orgId, kind, id };
}

/** Read an item from the full page's route params, or null when the kind is not a Library kind. */
export function resourceFromRoute(orgId: string, kind: string, id: string): ResourceRef | null {
  return isResourceKind(kind) ? { orgId, kind, id } : null;
}

/** The full page for one item. */
export function resourcePageHref(ref: ResourceRef): string {
  return `/orgs/${encodeURIComponent(ref.orgId)}/library/${ref.kind}/${encodeURIComponent(ref.id)}`;
}
