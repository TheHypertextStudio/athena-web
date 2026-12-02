'use client';

/**
 * Work-view default read, root query execution, and RPC post helper.
 */
import { OrganizationWorkViewDefault } from '@docket/work/saved-view-contract';
import type { ViewTarget } from '@docket/work/view-contract';
import type { ViewInstanceKey } from '@docket/work/work-view-contract';

import { api } from '@/lib/api';
import {
  apiQueryOptions,
  queryKeys,
  type RpcResponse,
  useApiListQuery,
  useApiQuery,
} from '@/lib/query';

import { validatedRpcResponse } from '../validated-rpc-response';
import {
  type DefaultWorkViewRecord,
  parseQueryResponse,
  type QueryRequestFor,
  type QueryResponseFor,
  type SavedViewFor,
} from './contracts';

/** Inputs required to execute one work-view query POST request. */
export interface PostWorkViewQueryInput<TTarget extends ViewTarget> {
  readonly organizationId: string;
  readonly target: TTarget;
  readonly request: QueryRequestFor<TTarget>;
}

/** Execute a validated work-view query request against the server cursor endpoint. */
export function postWorkViewQuery<TTarget extends ViewTarget>(
  input: PostWorkViewQueryInput<TTarget>,
): Promise<RpcResponse<QueryResponseFor<TTarget>>> {
  return validatedRpcResponse(
    () =>
      api.v1.orgs[':orgId']['work-views'].query.$post({
        param: { orgId: input.organizationId },
        json: input.request,
      }),
    { parse: (value) => parseQueryResponse(input.target, value) },
  );
}

/** Inputs required to load the workspace default definition for a work-view target. */
export interface UseWorkViewDefaultInput<TTarget extends ViewTarget> {
  readonly organizationId: string;
  readonly target: TTarget;
  readonly savedView: SavedViewFor<TTarget> | null | undefined;
}

/** Load the workspace default definition unless a saved view overrides it. */
export function useWorkViewDefault<TTarget extends ViewTarget>(
  input: UseWorkViewDefaultInput<TTarget>,
) {
  return useApiQuery({
    ...apiQueryOptions<DefaultWorkViewRecord | null>(
      queryKeys.workViewDefault(input.organizationId, input.target),
      async () => {
        const response = await validatedRpcResponse(
          () =>
            api.v1.orgs[':orgId']['work-views'].defaults[':target'].$get({
              param: { orgId: input.organizationId, target: input.target },
            }),
          OrganizationWorkViewDefault,
        );
        // A workspace with no default returns 404; absorb it as null rather than surfacing a fault.
        if (response.status === 404) {
          return {
            ok: true,
            status: 200,
            json: async () => null,
          } satisfies RpcResponse<null>;
        }
        return response;
      },
      'Could not load the workspace view default.',
      { select: (value) => (value ? OrganizationWorkViewDefault.parse(value) : null) },
    ),
    enabled: input.savedView == null,
  });
}

/** Inputs required to run the primary work-view roster query. */
export interface UseWorkViewQueryInput<TTarget extends ViewTarget> {
  readonly organizationId: string;
  readonly target: TTarget;
  readonly instanceKey: ViewInstanceKey;
  readonly request: QueryRequestFor<TTarget>;
  readonly requestKey: string;
  readonly timezone: string;
  readonly readyToQuery: boolean;
}

/** Run the primary work-view roster query once preferences and defaults are settled. */
export function useWorkViewQuery<TTarget extends ViewTarget>(
  input: UseWorkViewQueryInput<TTarget>,
) {
  return useApiListQuery(
    apiQueryOptions<QueryResponseFor<TTarget>>(
      queryKeys.workView(
        input.organizationId,
        input.target,
        input.instanceKey,
        input.requestKey,
        input.timezone,
      ),
      () =>
        postWorkViewQuery({
          organizationId: input.organizationId,
          target: input.target,
          request: input.request,
        }),
      `Could not load ${input.target}s.`,
      { enabled: input.readyToQuery },
    ),
  );
}
