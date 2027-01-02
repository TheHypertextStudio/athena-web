'use client';

/** Upload controller for inline video, audio, and downloadable file-card blocks in prose. */
import { notifyFailure } from '@docket/ui/components';
import type { Editor } from '@tiptap/core';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { DocumentMediaActions } from './document-media-node-view';
import {
  DOCUMENT_MEDIA_NODE,
  pendingDocumentMedia,
  readDocumentMediaAttributes,
} from './document-media-extension';

/** The server's limit for one uploaded file. */
const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const MAX_MEDIA_COPY = 'Files can be up to 50 MB.';

/** Options passed to {@link useDocumentMediaUploads}. */
export interface UseDocumentMediaUploadsOptions {
  readonly orgId: string | undefined;
  readonly editorRef: RefObject<Editor | null>;
}

/** Returned controls and live announcement for inline prose media uploads. */
export interface UseDocumentMediaUploadsResult {
  readonly actions: DocumentMediaActions;
  readonly announcement: string;
  readonly insertFiles: (files: readonly File[], position?: number) => boolean;
}

/** Upload inline prose media to `/v1/orgs/:orgId/document-media` with retry, replace, and remove. */
export function useDocumentMediaUploads({
  orgId,
  editorRef,
}: UseDocumentMediaUploadsOptions): UseDocumentMediaUploadsResult {
  const pendingRef = useRef<Map<string, File>>(new Map());
  const mountedRef = useRef(true);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const announce = useCallback((message: string): void => {
    if (mountedRef.current) setAnnouncement(message);
  }, []);

  const performUpload = useCallback(
    async (uploadId: string, file: File): Promise<void> => {
      await runMediaUpload({ orgId, editorRef, pendingRef, uploadId, file, announce });
    },
    [announce, editorRef, orgId],
  );

  const insertFiles = useCallback(
    (files: readonly File[], position?: number): boolean =>
      insertPendingMedia({ editor: editorRef.current, files, position, pendingRef, performUpload }),
    [editorRef, performUpload],
  );

  const retry = useCallback(
    (uploadId: string): void => {
      const file = pendingRef.current.get(uploadId);
      if (!file) return;
      patchNodeByUploadId(editorRef.current, uploadId, { status: 'uploading' });
      void performUpload(uploadId, file);
    },
    [editorRef, performUpload],
  );

  const forget = useCallback((uploadId: string): void => {
    pendingRef.current.delete(uploadId);
  }, []);

  const replace = useCallback(
    (position: number, file: File): void => {
      replacePendingMedia({ editor: editorRef.current, position, file, pendingRef, performUpload });
    },
    [editorRef, performUpload],
  );

  const actions = useMemo<DocumentMediaActions>(
    () => ({ retry, forget, replace }),
    [forget, replace, retry],
  );

  return { actions, announcement, insertFiles };
}

/** Drop files the server would refuse, naming each one so the person knows what is missing. */
function withinLimit(files: readonly File[]): readonly File[] {
  return files.filter((file) => {
    if (file.size <= MAX_MEDIA_BYTES) return true;
    notifyFailure({ title: `${file.name} wasn't added`, detail: MAX_MEDIA_COPY });
    return false;
  });
}

interface RunMediaUploadArgs {
  readonly orgId: string | undefined;
  readonly editorRef: RefObject<Editor | null>;
  readonly pendingRef: RefObject<Map<string, File>>;
  readonly uploadId: string;
  readonly file: File;
  readonly announce: (message: string) => void;
}

async function runMediaUpload({
  orgId,
  editorRef,
  pendingRef,
  uploadId,
  file,
  announce,
}: RunMediaUploadArgs): Promise<void> {
  if (!orgId) {
    patchNodeByUploadId(editorRef.current, uploadId, { status: 'failed' });
    announce(`Could not upload ${file.name}.`);
    return;
  }
  announce(`Uploading ${file.name}.`);
  try {
    const uploaded = await postMediaFile(orgId, file);
    pendingRef.current.delete(uploadId);
    patchNodeByUploadId(editorRef.current, uploadId, {
      kind: uploaded.mediaKind,
      src: uploaded.url,
      fileName: uploaded.fileName,
      mimeType: uploaded.mimeType,
      byteSize: uploaded.byteSize,
      status: 'ready',
      uploadId: '',
    });
    announce(`Uploaded ${uploaded.fileName}.`);
  } catch {
    patchNodeByUploadId(editorRef.current, uploadId, { status: 'failed' });
    announce(`Could not upload ${file.name}.`);
  }
}

interface InsertPendingMediaArgs {
  readonly editor: Editor | null;
  readonly files: readonly File[];
  readonly position: number | undefined;
  readonly pendingRef: RefObject<Map<string, File>>;
  readonly performUpload: (uploadId: string, file: File) => Promise<void>;
}

function insertPendingMedia({
  editor,
  files,
  position,
  pendingRef,
  performUpload,
}: InsertPendingMediaArgs): boolean {
  if (!editor || files.length === 0) return false;
  const accepted = withinLimit(files);
  if (accepted.length === 0) return true;
  const items = accepted.map((file) => {
    const uploadId = crypto.randomUUID();
    pendingRef.current.set(uploadId, file);
    return { uploadId, file, node: pendingDocumentMedia(file, uploadId) };
  });
  const at = position ?? editor.state.selection.from;
  editor
    .chain()
    .focus()
    .insertContentAt(
      at,
      items.map((item) => item.node),
    )
    .run();
  for (const item of items) void performUpload(item.uploadId, item.file);
  return true;
}

interface ReplacePendingMediaArgs {
  readonly editor: Editor | null;
  readonly position: number;
  readonly file: File;
  readonly pendingRef: RefObject<Map<string, File>>;
  readonly performUpload: (uploadId: string, file: File) => Promise<void>;
}

function replacePendingMedia({
  editor,
  position,
  file,
  pendingRef,
  performUpload,
}: ReplacePendingMediaArgs): void {
  if (!editor || withinLimit([file]).length === 0) return;
  const uploadId = crypto.randomUUID();
  pendingRef.current.set(uploadId, file);
  editor
    .chain()
    .focus()
    .insertContentAt({ from: position, to: position + 1 }, pendingDocumentMedia(file, uploadId))
    .run();
  void performUpload(uploadId, file);
}

interface MediaUploadResponse {
  readonly url: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly mediaKind: 'video' | 'audio' | 'file';
  readonly byteSize: number;
}

async function postMediaFile(orgId: string, file: File): Promise<MediaUploadResponse> {
  const form = new FormData();
  form.set('file', file);
  const response = await fetch(`/v1/orgs/${encodeURIComponent(orgId)}/document-media`, {
    method: 'POST',
    credentials: 'include',
    body: form,
  });
  if (!response.ok) throw new Error('media_upload_failed');
  return (await response.json()) as MediaUploadResponse;
}

function patchNodeByUploadId(
  editor: Editor | null,
  uploadId: string,
  attrs: Readonly<Record<string, unknown>>,
): void {
  if (!editor) return;
  const matches: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== DOCUMENT_MEDIA_NODE) return true;
    if (readDocumentMediaAttributes(node.attrs).uploadId === uploadId) matches.push(pos);
    return true;
  });
  if (matches.length === 0) return;
  const transaction = editor.state.tr;
  for (const pos of matches) {
    const node = editor.state.doc.nodeAt(pos);
    if (node) transaction.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
  }
  editor.view.dispatch(transaction);
}
