'use client';

import type { JSX } from 'react';

import { DetailBackBreadcrumb } from '@/components/views/detail-back-breadcrumb';

/** Props for {@link ProjectBreadcrumb}. */
export interface ProjectBreadcrumbProps {
  readonly orgId: string;
  readonly projectLabel: string;
}

/** Return to the project collection without conflating a program relationship with work identity. */
export function ProjectBreadcrumb({ orgId, projectLabel }: ProjectBreadcrumbProps): JSX.Element {
  return <DetailBackBreadcrumb href={`/orgs/${orgId}/projects`} label={projectLabel} />;
}
