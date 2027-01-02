'use client';

import { failureMessage } from '@/lib/failure-presentation';
import { useState } from 'react';
import { transferFile } from './resumable-upload';
import { uploadControl } from './upload-control';
import type {
  AttachmentOut,
  InheritedResources,
  ResourceDetailsPatch,
  ResourcePurpose,
  WorkResourceSubjectType,
} from '@docket/work/attachment-contract';
import { api } from './api';
import { fetchAllCursorPages } from './fetch-all-cursor-pages';
import { apiQueryOptions, unwrap, useApiMutation, useApiQuery } from './query';

/** A link someone is adding, with what it is for in this work. */
export interface ResourceLinkInput {
  readonly title: string;
  readonly url: string;
  readonly purpose?: ResourcePurpose | undefined;
  readonly note?: string | undefined;
}

/** Resource state and person-facing actions for one work item. */
export interface WorkResourcesData {
  readonly resources: readonly AttachmentOut[];
  /** Parent records' resources, read by reference. */
  readonly inherited: readonly InheritedResources[];
  readonly loading: boolean;
  readonly pending: boolean;
  readonly uploading: boolean;
  readonly uploadProgress: number;
  readonly error: string | null;
  readonly loadFailure: unknown;
  /** Add a link; the promise settles when the server has it, for callers that retry. */
  readonly add: (input: ResourceLinkInput) => Promise<unknown>;
  /** Upload a file; the promise settles when the server has it, for callers that retry. */
  readonly upload: (file: File) => Promise<unknown>;
  readonly update: (id: string, details: ResourceDetailsPatch) => Promise<unknown>;
  readonly remove: (id: string) => void;
  readonly downloadHref: (id: string) => string;
  readonly retry: () => void;
}

/** The cache key every reader and writer of one work item's resources shares. */
export function workResourcesKey(
  orgId: string,
  subjectType: WorkResourceSubjectType,
  subjectId: string,
) {
  return ['work-resources', orgId, subjectType, subjectId] as const;
}

/**
 * Same-origin download URL for one resource file.
 *
 * @param inline - Open a PDF or image in the browser's viewer instead of downloading it.
 */
export function workResourceFileHref(
  orgId: string,
  subjectType: WorkResourceSubjectType,
  subjectId: string,
  attachmentId: string,
  inline = false,
): string {
  const base = `/v1/orgs/${encodeURIComponent(orgId)}/work-resources/${subjectType}/${encodeURIComponent(subjectId)}/${encodeURIComponent(attachmentId)}/download`;
  return inline ? `${base}?disposition=inline` : base;
}

function resourceRoute() {
  return api.v1.orgs[':orgId']['work-resources'][':subjectType'][':subjectId'];
}

interface ResourceOwnerParam {
  readonly orgId: string;
  readonly subjectType: WorkResourceSubjectType;
  readonly subjectId: string;
}

/** Every write to one work item's resources, each refreshing the shared list on settle. */
function useResourceWrites(owner: ResourceOwnerParam, onProgress: (percent: number) => void) {
  // An object literal, not the interface, satisfies the RPC client's indexed param type.
  const param = { orgId: owner.orgId, subjectType: owner.subjectType, subjectId: owner.subjectId };
  const route = resourceRoute();
  const key = workResourcesKey(param.orgId, param.subjectType, param.subjectId);
  const add = useApiMutation({
    mutationFn: (json: ResourceLinkInput & { requestId: string }) =>
      unwrap(() => route.$post({ param, json }), 'Could not add the resource.'),
    invalidateKeys: [key],
  });
  const upload = useApiMutation({
    mutationFn: ({ file, requestId }: { file: File; requestId: string }) => {
      onProgress(0);
      return transferFile({
        file,
        requestId,
        destination: { kind: 'work', subjectType: param.subjectType, subjectId: param.subjectId },
        control: uploadControl(param.orgId),
        onProgress,
      });
    },
    invalidateKeys: [key],
  });
  const update = useApiMutation({
    mutationFn: ({ id, details }: { id: string; details: ResourceDetailsPatch }) =>
      unwrap(
        () =>
          route[':attachmentId'].$patch({ param: { ...param, attachmentId: id }, json: details }),
        'Could not save what this resource is for.',
      ),
    invalidateKeys: [key],
  });
  const remove = useApiMutation({
    mutationFn: (attachmentId: string) =>
      unwrap(
        () => route[':attachmentId'].$delete({ param: { ...param, attachmentId } }),
        'Could not remove the resource.',
      ),
    invalidateKeys: [key],
  });
  return { add, upload, update, remove };
}

/** Load and manage one work item's resources through the typed application query layer. */
export function useWorkResources(
  orgId: string,
  subjectType: WorkResourceSubjectType,
  subjectId: string,
): WorkResourcesData {
  const [uploadProgress, setUploadProgress] = useState(0);
  const param = { orgId, subjectType, subjectId };
  const route = resourceRoute();
  const key = workResourcesKey(orgId, subjectType, subjectId);
  const list = useApiQuery(
    apiQueryOptions(
      key,
      () =>
        fetchAllCursorPages((cursor) =>
          route.$get({
            param,
            query: { limit: '100', ...(cursor ? { cursor } : {}) },
          }),
        ),
      'Could not load resources.',
    ),
  );
  const inherited = useApiQuery(
    apiQueryOptions(
      [...key, 'inherited'] as const,
      () => route.inherited.$get({ param }),
      'Could not load resources from parent work.',
    ),
  );
  const { add, upload, update, remove } = useResourceWrites(param, setUploadProgress);
  // Writes use the shared mutation notice, including retry of the original variables.
  // A read failure belongs in its resource region; do not show the same write error twice.
  const error = list.error;
  return {
    resources: list.data?.items ?? [],
    inherited: inherited.data?.groups ?? [],
    loading: list.isPending,
    pending: add.isPending || upload.isPending || update.isPending || remove.isPending,
    uploading: upload.isPending,
    uploadProgress,
    error: error ? failureMessage(error, 'Could not load resources.') : null,
    loadFailure: list.error,
    add: (input) => add.mutateAsync({ ...input, requestId: crypto.randomUUID() }),
    upload: (file) => upload.mutateAsync({ file, requestId: crypto.randomUUID() }),
    update: (id, details) => update.mutateAsync({ id, details }),
    remove: (id: string): void => {
      remove.mutate(id);
    },
    retry: (): void => {
      void list.refetch();
    },
    downloadHref: (attachmentId: string): string =>
      workResourceFileHref(orgId, subjectType, subjectId, attachmentId),
  };
}
