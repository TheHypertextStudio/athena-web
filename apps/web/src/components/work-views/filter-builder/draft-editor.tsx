'use client';

/**
 * Recursive group and predicate draft tree editor for the advanced work-view filter builder.
 */
import { Plus, X } from '@docket/ui/icons';
import { Button, ControlGroup, Row, Select, Stack, Surface } from '@docket/ui/primitives';
import type { ViewTarget } from '@docket/work/view-contract';
import type { ReactElement } from 'react';

import type {
  WorkViewFacetResponseForTarget,
  WorkViewFilterDraftFor,
  WorkViewFilterFieldKey,
} from '../view-state';

import type { DraftGroup, DraftIdentity } from './contracts';
import { emptyPredicate } from './draft-state';
import { PredicateDraftEditor } from './predicate-draft-editor';

/** Props for {@link DraftEditor}. */
export interface DraftEditorProps<TTarget extends ViewTarget> {
  readonly target: TTarget;
  readonly timezone: string;
  readonly draft: WorkViewFilterDraftFor<TTarget>;
  readonly identity: DraftIdentity;
  readonly path: readonly number[];
  readonly negatedNodeIds: ReadonlySet<string>;
  readonly facetResponse?: WorkViewFacetResponseForTarget<TTarget> | undefined;
  readonly facetLoading: boolean;
  readonly facetHasMore: boolean;
  readonly facetLoadingMore: boolean;
  readonly facetError?: unknown;
  readonly onFacetLoadMore?: (() => void) | undefined;
  readonly onFacetRetry?: (() => void) | undefined;
  readonly onFacetRequest?:
    ((field: WorkViewFilterFieldKey<TTarget>, search: string) => void) | undefined;
  readonly onReplace: (path: readonly number[], draft: WorkViewFilterDraftFor<TTarget>) => void;
  readonly onAppend: (path: readonly number[], draft: WorkViewFilterDraftFor<TTarget>) => void;
  readonly onNegate: (nodeId: string) => void;
  readonly onRemove?: ((path: readonly number[]) => void) | undefined;
}

interface GroupDraftEditorProps<TTarget extends ViewTarget> extends Omit<
  DraftEditorProps<TTarget>,
  'draft'
> {
  readonly draft: DraftGroup<TTarget>;
}

interface GroupHeaderBarProps<TTarget extends ViewTarget> {
  readonly draft: DraftGroup<TTarget>;
  readonly identityId: string;
  readonly path: readonly number[];
  readonly groupName: string;
  readonly negated: boolean;
  readonly onReplace: (path: readonly number[], draft: WorkViewFilterDraftFor<TTarget>) => void;
  readonly onNegate: (nodeId: string) => void;
  readonly onRemove?: ((path: readonly number[]) => void) | undefined;
}

interface GroupAddButtonsProps<TTarget extends ViewTarget> {
  readonly path: readonly number[];
  readonly groupName: string;
  readonly onAppend: (path: readonly number[], draft: WorkViewFilterDraftFor<TTarget>) => void;
}

function GroupHeaderBar<TTarget extends ViewTarget>({
  draft,
  identityId,
  path,
  groupName,
  negated,
  onReplace,
  onNegate,
  onRemove,
}: GroupHeaderBarProps<TTarget>): ReactElement {
  return (
    <Row justify="between">
      <Select
        aria-label="Filter group operator"
        value={draft.join}
        onChange={(event) => {
          onReplace(path, {
            ...draft,
            join: event.target.value === 'any' ? 'any' : 'all',
          });
        }}
      >
        <option value="all">All conditions</option>
        <option value="any">Any condition</option>
      </Select>
      <ControlGroup controlSize="xs">
        <Button
          variant="ghost"
          aria-pressed={negated}
          aria-label={`Negate ${groupName}`}
          onClick={() => {
            onNegate(identityId);
          }}
        >
          Not
        </Button>
        {onRemove && path.length > 0 ? (
          <Button
            variant="ghost"
            iconOnly
            aria-label={`Remove ${groupName}`}
            onClick={() => {
              onRemove(path);
            }}
          >
            <X aria-hidden />
          </Button>
        ) : null}
      </ControlGroup>
    </Row>
  );
}

function GroupAddButtons<TTarget extends ViewTarget>({
  path,
  groupName,
  onAppend,
}: GroupAddButtonsProps<TTarget>): ReactElement {
  return (
    <ControlGroup controlSize="xs">
      <Button
        variant="ghost"
        aria-label={`Add condition to ${groupName}`}
        onClick={() => {
          onAppend(path, emptyPredicate<TTarget>());
        }}
      >
        <Plus aria-hidden />
        Condition
      </Button>
      <Button
        variant="ghost"
        aria-label={`Add group to ${groupName}`}
        onClick={() => {
          onAppend(path, {
            kind: 'group',
            join: 'all',
            children: [emptyPredicate<TTarget>()],
          });
        }}
      >
        <Plus aria-hidden />
        Group
      </Button>
    </ControlGroup>
  );
}

function GroupDraftEditor<TTarget extends ViewTarget>(
  props: GroupDraftEditorProps<TTarget>,
): ReactElement {
  const { draft, identity, path, negatedNodeIds, onReplace, onAppend, onNegate, onRemove } = props;
  const groupNumber = path.length + 1;
  const groupName = path.length === 0 ? 'root filter group' : `filter group ${String(groupNumber)}`;

  return (
    <Surface
      tone="well"
      shape="small"
      pad="tight"
      as="section"
      role="group"
      aria-label={`Filter group ${String(groupNumber)}`}
    >
      <Stack gap={2}>
        <GroupHeaderBar
          draft={draft}
          identityId={identity.id}
          path={path}
          groupName={groupName}
          negated={negatedNodeIds.has(identity.id)}
          onReplace={onReplace}
          onNegate={onNegate}
          onRemove={onRemove}
        />
        {draft.children.map((child, index) => {
          const childIdentity = identity.children[index];
          return childIdentity ? (
            <DraftEditor
              {...props}
              key={childIdentity.id}
              draft={child}
              identity={childIdentity}
              path={[...path, index]}
            />
          ) : null;
        })}
        <GroupAddButtons path={path} groupName={groupName} onAppend={onAppend} />
      </Stack>
    </Surface>
  );
}

/** Render either a nested filter group or a single predicate row from the draft tree. */
export function DraftEditor<TTarget extends ViewTarget>(
  props: DraftEditorProps<TTarget>,
): ReactElement {
  if (props.draft.kind === 'group') {
    return <GroupDraftEditor {...props} draft={props.draft} />;
  }
  return <PredicateDraftEditor {...props} draft={props.draft} />;
}
