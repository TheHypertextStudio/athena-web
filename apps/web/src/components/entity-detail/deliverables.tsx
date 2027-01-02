'use client';

import type { DeliverableOut } from '@docket/work/attachment-contract';
import { InlineBanner } from '@docket/ui/components';
import { formatBytes } from '@docket/ui';
import { type LucideIcon, Paperclip, RefreshCw, X } from '@docket/ui/icons';
import { Button, Tooltip, TooltipContent, TooltipTrigger } from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import { useRef, type JSX, type ReactNode } from 'react';
import { fileFormatIcon } from '@/components/library/resource-icon';
import { FileCard } from '@/components/media/file-card';
import { AudioCard } from '@/components/media/media-player';
import { MediaRow } from '@/components/media/media-row';
import { PictureCard } from '@/components/media/picture-card';
import { VideoCard } from '@/components/media/video-card';
import { useDeliverableDraft, type DeliverableDraftState } from '@/lib/use-deliverable-draft';

/** Props shared by the comment and update attachment picker. */
export interface DeliverablePickerProps {
  readonly orgId: string;
  /** The composer these files belong to, unique across workspaces. */
  readonly box: string;
  readonly files: readonly DeliverableOut[];
  readonly disabled: boolean;
  readonly onChange: (files: DeliverableOut[]) => void;
  readonly onBusy: (busy: boolean) => void;
  /** Primary composer action, aligned with the file chooser. */
  readonly primaryAction?: ReactNode;
  /** Optional composer controls such as update health. */
  readonly secondaryActions?: ReactNode;
  /**
   * A writing surface to set on the same line as the attach and post buttons, so an empty composer
   * is one line tall. Without it the buttons take a row of their own under the caller's editor.
   */
  readonly field?: ReactNode;
}

/** Render a compact, named list of authenticated file downloads beneath a post. */
export function DeliverableList({
  files = [],
}: {
  readonly files?: readonly DeliverableOut[] | undefined;
}): JSX.Element | null {
  if (files.length === 0) return null;
  return (
    <ul aria-label="Attached files" className="mt-2 flex min-w-0 flex-col gap-2">
      {files.map((file) => (
        <li key={file.id} className="flex min-w-0 flex-col gap-1">
          <Deliverable file={file} />
        </li>
      ))}
    </ul>
  );
}

interface DeliverableProps {
  readonly file: DeliverableOut;
  /** Set while the file is still in a draft: nothing to download yet, and a way to take it out. */
  readonly draftAction?: ReactNode;
}

/** One attached file, in the same card as media anywhere else. */
function Deliverable({ file, draftAction }: DeliverableProps): JSX.Element {
  const type = file.mimeType.toLowerCase();
  const { previewUrl, title } = file;
  const drafted = draftAction !== undefined;
  const shared = {
    name: title,
    fileName: file.fileName,
    mimeType: file.mimeType,
    byteSize: file.byteSize,
    downloadHref: drafted ? undefined : file.downloadUrl,
    trailing: draftAction,
  };
  if (previewUrl && type.startsWith('image/')) {
    return (
      <PictureCard
        src={previewUrl}
        alt={title}
        fileName={file.fileName}
        byteSize={file.byteSize}
        downloadHref={shared.downloadHref}
        downloadable={!drafted}
        compact={drafted}
        trailing={draftAction}
      />
    );
  }
  if (previewUrl && type.startsWith('video/')) return <VideoCard {...shared} src={previewUrl} />;
  if (previewUrl && type.startsWith('audio/')) return <AudioCard {...shared} src={previewUrl} />;
  return <FileCard {...shared} previewSrc={previewUrl} />;
}

/** Upload and remove private draft files, retaining successful uploads through post failures. */
export function DeliverablePicker({
  orgId,
  box,
  files,
  disabled,
  onChange,
  onBusy,
  primaryAction,
  secondaryActions,
  field,
}: DeliverablePickerProps): JSX.Element {
  const { busy, error, pending, select, retry, cancel, removePending, remove } =
    useDeliverableDraft({ orgId, box, files, disabled, onChange, onBusy });
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <SelectedDeliverables files={files} disabled={disabled} onRemove={remove} />
      <PendingDeliverables
        pending={pending}
        disabled={disabled}
        retry={retry}
        cancel={cancel}
        removePending={removePending}
      />
      {error ? <InlineBanner tone="critical" density="compact" title={error} /> : null}
      <DeliverableActions
        busy={busy}
        disabled={disabled}
        fileCount={files.length}
        select={select}
        primaryAction={primaryAction}
        secondaryActions={secondaryActions}
        field={field}
      />
    </div>
  );
}

function DeliverableActions({
  busy,
  disabled,
  fileCount,
  select,
  primaryAction,
  secondaryActions,
  field,
}: {
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly fileCount: number;
  readonly select: (files: readonly File[]) => Promise<void>;
  readonly primaryAction?: ReactNode;
  readonly secondaryActions?: ReactNode;
  readonly field?: ReactNode;
}): JSX.Element {
  const inline = field !== undefined;
  const input = useRef<HTMLInputElement>(null);
  // placeholder: live screen-reader upload status while deliverable attachments upload
  return (
    // `items-end` keeps the buttons beside the last line as the text grows.
    <div className={cn('flex justify-between gap-2', inline ? 'items-end' : 'items-center')}>
      <div className={cn('flex min-w-0 gap-1', inline ? 'flex-1 items-end' : 'items-center')}>
        <input
          ref={input}
          type="file"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose files to attach"
          disabled={disabled || busy}
          onChange={(event) => {
            const chosen = Array.from(event.target.files ?? []);
            event.target.value = '';
            void select(chosen);
          }}
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              iconOnly={inline}
              aria-label="Attach files"
              disabled={disabled || busy || fileCount >= 10}
              onClick={() => input.current?.click()}
            >
              <Paperclip aria-hidden="true" className="size-4" />
              {inline ? null : <span className="hidden sm:inline">Attach files</span>}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            Up to 10 files · 100 MiB each
            <br />
            Unposted files kept privately for 7 days.
          </TooltipContent>
        </Tooltip>
        {inline ? <div className="min-w-0 flex-1">{field}</div> : null}
        {secondaryActions}
        <span className="sr-only" role="status">
          {busy ? 'Uploading selected files…' : ''}
        </span>
      </div>
      {primaryAction}
    </div>
  );
}

function SelectedDeliverables({
  files,
  disabled,
  onRemove,
}: {
  readonly files: readonly DeliverableOut[];
  readonly disabled: boolean;
  readonly onRemove: (id: string) => Promise<void>;
}): JSX.Element | null {
  return files.length > 0 ? (
    <ul aria-label="Selected files" className="flex flex-col gap-2">
      {files.map((file) => (
        <li key={file.id} className="min-w-0">
          <Deliverable
            file={file}
            draftAction={
              <Button
                type="button"
                variant="ghost"
                controlSize="sm"
                iconOnly
                aria-label={`Remove ${file.title}`}
                disabled={disabled}
                onClick={() => {
                  void onRemove(file.id);
                }}
              >
                <X aria-hidden="true" className="size-5" />
              </Button>
            }
          />
        </li>
      ))}
    </ul>
  ) : null;
}

function PendingDeliverables({
  pending,
  disabled,
  retry,
  cancel,
  removePending,
}: Pick<DeliverableDraftState, 'pending' | 'retry' | 'cancel' | 'removePending'> & {
  readonly disabled: boolean;
}): JSX.Element | null {
  return pending.length > 0 ? (
    <ul aria-label="Uploads in progress" className="flex flex-col gap-2">
      {pending.map((item) => (
        <li key={item.key} aria-live="polite" className="min-w-0">
          <MediaRow
            icon={fileFormatIcon(item.file.type, item.file.name)}
            title={item.file.name}
            meta={pendingStatus(item)}
            onOpen={null}
            actions={
              item.state === 'uploading' || item.state === 'queued' ? (
                <PendingAction
                  label={`Cancel upload of ${item.file.name}`}
                  icon={X}
                  onPress={() => {
                    cancel(item.key);
                  }}
                />
              ) : (
                <>
                  <PendingAction
                    label={`Retry upload of ${item.file.name}`}
                    icon={RefreshCw}
                    disabled={disabled}
                    onPress={() => void retry(item.key)}
                  />
                  <PendingAction
                    label={`Remove ${item.file.name} from this upload`}
                    icon={X}
                    disabled={disabled}
                    onPress={() => {
                      removePending(item.key);
                    }}
                  />
                </>
              )
            }
          >
            {item.state === 'uploading' ? (
              <progress
                aria-label={`Uploading ${item.file.name}`}
                max={100}
                value={item.progress}
                className="[&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-surface-container-highest [&::-webkit-progress-value]:bg-primary bg-surface-container-highest block h-1 w-full appearance-none border-0"
              />
            ) : null}
          </MediaRow>
        </li>
      ))}
    </ul>
  ) : null;
}

interface PendingActionProps {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly disabled?: boolean | undefined;
  readonly onPress: () => void;
}

/** One icon button on a file that has not finished uploading. */
function PendingAction({
  label,
  icon: Icon,
  disabled = false,
  onPress,
}: PendingActionProps): JSX.Element {
  return (
    <Button
      type="button"
      variant="ghost"
      controlSize="sm"
      iconOnly
      aria-label={label}
      disabled={disabled}
      onClick={onPress}
    >
      <Icon aria-hidden="true" className="size-5" />
    </Button>
  );
}

/** What is happening to the file, and how big it is while it is on its way. */
function pendingStatus(item: DeliverableDraftState['pending'][number]): string {
  const size = formatBytes(item.file.size);
  if (item.state === 'uploading') return `Uploading · ${size}`;
  if (item.state === 'queued') return `Waiting to upload · ${size}`;
  return item.state === 'cancelled'
    ? 'Upload cancelled. Retry or remove this file.'
    : 'Upload failed. Retry or remove this file.';
}
