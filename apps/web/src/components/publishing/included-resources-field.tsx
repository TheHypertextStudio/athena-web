/** The list in the publish dialog of attached files and links that a public page may show. */
import { formatBytes } from '@docket/ui';
import { Checkbox, Surface, Text } from '@docket/ui/primitives';
import type { PublicationResourceRef, PublicationSubjectKind } from '@docket/work/publish-contract';
import type { JSX } from 'react';

import { useWorkResources } from '@/lib/use-work-resources';

/** Choose which attached files and links a public page shows. */
export function IncludedResourcesField({
  orgId,
  subjectKind,
  subjectId,
  selected,
  disabled,
  onToggle,
}: IncludedResourcesFieldProps): JSX.Element | null {
  const { resources } = useWorkResources(orgId, subjectKind, subjectId);
  const shareable = resources.filter(
    (resource) => resource.kind === 'file' || (resource.kind === 'url' && resource.url !== null),
  );
  if (shareable.length === 0) return null;
  const selectedIds = new Set(
    selected.filter((ref) => ref.kind === 'attachment').map((ref) => ref.id),
  );
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <Text as="p" token="label-large">
          Included resources
        </Text>
        <Text as="p" token="body-small" tone="muted">
          Attached files and links stay private unless you include the files and links.
        </Text>
      </div>
      <Surface
        tone="well"
        shape="small"
        className="flex max-h-44 flex-col gap-px overflow-y-auto p-1"
      >
        {shareable.map((resource) => {
          const checked = selectedIds.has(resource.id);
          const meta = resourceMetaLabel(
            resource.kind,
            resource.fileName,
            resource.byteSize,
            resource.url,
          );
          const inputId = `brief-resource-${resource.id}`;
          return (
            <label
              key={resource.id}
              htmlFor={inputId}
              className="hover:bg-surface-container-low rounded-corner-xs flex cursor-pointer items-center gap-3 px-2.5 py-2"
            >
              <Checkbox
                id={inputId}
                checked={checked}
                disabled={disabled}
                onChange={(event) => {
                  onToggle({ kind: 'attachment', id: resource.id }, event.target.checked);
                }}
              />
              <span className="text-body-medium text-on-surface min-w-0 flex-1 truncate">
                {resource.title}
              </span>
              {meta ? (
                <Text as="span" token="label-medium" tone="muted" className="shrink-0" numeric>
                  {meta}
                </Text>
              ) : null}
            </label>
          );
        })}
      </Surface>
    </div>
  );
}

interface IncludedResourcesFieldProps {
  readonly orgId: string;
  readonly subjectKind: PublicationSubjectKind;
  readonly subjectId: string;
  readonly selected: readonly PublicationResourceRef[];
  readonly disabled: boolean;
  readonly onToggle: (ref: PublicationResourceRef, included: boolean) => void;
}

/** What a file or link says after its name. */
function resourceMetaLabel(
  kind: string,
  fileName: string | null,
  byteSize: number | null,
  url: string | null,
): string {
  if (kind === 'file') {
    const ext = /\.([a-z0-9]{1,8})$/i.exec(fileName ?? '')?.[1]?.toUpperCase() ?? null;
    return [ext, byteSize === null ? null : formatBytes(byteSize)]
      .filter((part): part is string => part !== null)
      .join(' · ');
  }
  if (url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return 'Link';
    }
  }
  return 'Link';
}
