'use client';

import type { AttachmentOut, InheritedResources } from '@docket/work/attachment-contract';
import type { JSX } from 'react';
import Link from '@/components/docket-link';
import { workResourceFileHref } from '@/lib/use-work-resources';
import { ResourceRow } from './resource-row';

/** One parent's resources after removing links the child already lists. */
export interface InheritedGroup {
  readonly group: InheritedResources;
  readonly items: readonly AttachmentOut[];
}

/** Props for {@link InheritedResourceGroups}. */
export interface InheritedResourceGroupsProps {
  readonly orgId: string;
  readonly groups: readonly InheritedGroup[];
  readonly onViewImage: (resource: AttachmentOut, owner: InheritedResources) => void;
}

const PARENT_PATH: Readonly<Record<InheritedResources['subjectType'], string>> = {
  task: 'tasks',
  project: 'projects',
  program: 'programs',
  initiative: 'initiatives',
};

/** In-app address of the record that owns a group of shared resources. */
function parentHref(orgId: string, group: InheritedResources): string {
  return `/orgs/${orgId}/${PARENT_PATH[group.subjectType]}/${group.subjectId}?tab=resources`;
}

/** Resources this work reads from the records above it; each is edited where it lives. */
export function InheritedResourceGroups({
  orgId,
  groups,
  onViewImage,
}: InheritedResourceGroupsProps): JSX.Element | null {
  if (groups.length === 0) return null;
  return (
    <>
      {groups.map(({ group, items }) => (
        <section
          key={`${group.subjectType}:${group.subjectId}`}
          aria-label={`From ${group.name}`}
          className="flex flex-col gap-2"
        >
          <h3 className="text-on-surface-variant text-title-small px-1">
            From{' '}
            <Link href={parentHref(orgId, group)} className="text-on-surface hover:underline">
              {group.name}
            </Link>
          </h3>
          <ul className="bg-surface-container-low rounded-xl p-2">
            {items.map((resource) => (
              <ResourceRow
                key={resource.id}
                resource={resource}
                files={{
                  download: (id) =>
                    workResourceFileHref(orgId, group.subjectType, group.subjectId, id),
                  view: (id) =>
                    workResourceFileHref(orgId, group.subjectType, group.subjectId, id, true),
                }}
                onViewImage={(item) => {
                  onViewImage(item, group);
                }}
              />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
