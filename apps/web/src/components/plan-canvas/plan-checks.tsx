'use client';

/**
 * `components/plan-canvas/plan-checks` — what Docket changed on a draft node, in the inspector.
 *
 * @remarks
 * A plan check marks something on a draft the person should look at, such as an imported item's
 * title that Docket filled in from its description or a due date it could not read. The inspector
 * shows them in a warning banner above the node's fields, one line each. Editing the field a check
 * concerns settles it in the reducer; Looks right settles every check on the node and keeps its
 * fields as they are. A check is not a failure, so it takes the warning tone, never the error one.
 */
import { InlineBanner } from '@docket/ui/components';
import { CircleAlert } from '@docket/ui/icons';
import { Stack } from '@docket/ui/primitives';
import type { PlanNode, PlanOp } from '@docket/work/plan-draft-contract';
import type { JSX } from 'react';

import { PLAN_CHECK_LABEL } from './plan-status';

/** Props for {@link PlanChecks}. */
interface PlanChecksProps {
  readonly node: PlanNode;
  readonly canEdit: boolean;
  readonly onApply: (ops: readonly PlanOp[]) => Promise<unknown>;
}

/** What Docket changed on a draft, one line each, and Looks right to settle them. */
export function PlanChecks({ node, canEdit, onApply }: PlanChecksProps): JSX.Element | null {
  const checks = node.status === 'draft' ? (node.checks ?? []) : [];
  if (checks.length === 0) return null;
  return (
    <InlineBanner
      tone="warning"
      title={PLAN_CHECK_LABEL}
      icon={<CircleAlert aria-hidden="true" className="size-4" />}
      action={
        canEdit
          ? {
              label: 'Looks right',
              onSelect: () => {
                void onApply([{ op: 'clear_checks', ref: node.ref }]);
              },
            }
          : undefined
      }
    >
      <Stack as="ul" gap={1}>
        {checks.map((check) => (
          <li key={`${check.field}:${check.note}`}>{check.note}</li>
        ))}
      </Stack>
    </InlineBanner>
  );
}
