'use client';

/**
 * Top-level FilterBuilder popover shell, searchable property picker, and draft state hook.
 */
import { Filter } from '@docket/ui/icons';
import {
  Button,
  ControlGroup,
  Input,
  Popover,
  PopoverBody,
  PopoverContent,
  PopoverFooter,
  PopoverHeader,
  PopoverTrigger,
  Separator,
  Stack,
} from '@docket/ui/primitives';
import type { ViewTarget } from '@docket/work/view-contract';
import {
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
  useMemo,
  useRef,
  useState,
} from 'react';

import { labelTarget } from '../filter-editor-labels';
import {
  parseFilterDraft,
  type WorkViewFilterDraftFor,
  type WorkViewFilterFieldMetadata,
  type WorkViewFilterFor,
  workViewFilterFieldCatalog,
} from '../view-state';

import { type DraftGroup, type FilterBuilderProps, LOCAL_TIMEZONE } from './contracts';
import { DraftEditor } from './draft-editor';
import {
  appendDraft,
  appendIdentity,
  collectIdentityIds,
  identityAtPath,
  identityForDraft,
  negatedPathsForIdentity,
  removeDraft,
  removeIdentity,
  replaceDraft,
  seedEditor,
} from './draft-state';

interface PropertySearchHeaderProps {
  readonly query: string;
  readonly fieldCount: number;
  readonly fieldButtons: RefObject<(HTMLButtonElement | null)[]>;
  readonly onQueryChange: (query: string) => void;
}

interface PropertyPickerListProps<TTarget extends ViewTarget> {
  readonly fields: readonly WorkViewFilterFieldMetadata<TTarget>[];
  readonly fieldButtons: RefObject<(HTMLButtonElement | null)[]>;
  readonly onSelectField: (field: WorkViewFilterFieldMetadata<TTarget>) => void;
}

interface FilterBuilderFooterProps {
  readonly advanced: boolean;
  readonly canApply: boolean;
  readonly onEnterAdvanced: () => void;
  readonly onExitAdvanced: () => void;
  readonly onApply: () => void;
}

interface FilterBuilderControllerOptions<TTarget extends ViewTarget> {
  readonly target: TTarget;
  readonly filter?: WorkViewFilterFor<TTarget> | null | undefined;
  readonly open?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
}

function handlePropertyArrowNavigation(
  event: KeyboardEvent<HTMLButtonElement>,
  index: number,
  fieldCount: number,
  fieldButtons: RefObject<(HTMLButtonElement | null)[]>,
): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const direction = event.key === 'ArrowDown' ? 1 : -1;
  const nextIndex = (index + direction + fieldCount) % fieldCount;
  fieldButtons.current[nextIndex]?.focus();
}

function PropertySearchHeader({
  query,
  fieldCount,
  fieldButtons,
  onQueryChange,
}: PropertySearchHeaderProps): ReactElement {
  return (
    <PopoverHeader inset="compact">
      <Input
        variant="filled"
        controlSize="lg"
        type="search"
        role="searchbox"
        aria-label="Search filters"
        placeholder="Search properties"
        value={query}
        onChange={(event) => {
          onQueryChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          const index = event.key === 'ArrowDown' ? 0 : fieldCount - 1;
          fieldButtons.current[index]?.focus();
        }}
      />
    </PopoverHeader>
  );
}

function PropertyPickerList<TTarget extends ViewTarget>({
  fields,
  fieldButtons,
  onSelectField,
}: PropertyPickerListProps<TTarget>): ReactElement {
  return (
    <Stack as="ul" aria-label="Filter properties" gap={0}>
      {fields.map((field, index) => (
        <li key={field.key}>
          <Button
            type="button"
            ref={(element) => {
              fieldButtons.current[index] = element;
            }}
            variant="ghost"
            className="w-full justify-start"
            onKeyDown={(event) => {
              handlePropertyArrowNavigation(event, index, fields.length, fieldButtons);
            }}
            onClick={() => {
              onSelectField(field);
            }}
          >
            {field.label}
          </Button>
        </li>
      ))}
    </Stack>
  );
}

function FilterBuilderFooter({
  advanced,
  canApply,
  onEnterAdvanced,
  onExitAdvanced,
  onApply,
}: FilterBuilderFooterProps): ReactElement {
  return (
    <>
      <Separator />
      <PopoverFooter inset="compact">
        {!advanced ? (
          <Button
            type="button"
            variant="ghost"
            className="w-full justify-start"
            onClick={onEnterAdvanced}
          >
            Advanced filter
          </Button>
        ) : (
          <ControlGroup controlSize="lg" className="w-full justify-between">
            <Button variant="ghost" onClick={onExitAdvanced}>
              Back to properties
            </Button>
            <Button disabled={!canApply} onClick={onApply}>
              <Filter aria-hidden />
              Apply filter
            </Button>
          </ControlGroup>
        )}
      </PopoverFooter>
    </>
  );
}

function buildSingleFieldDraft<TTarget extends ViewTarget>(
  field: WorkViewFilterFieldMetadata<TTarget>,
): DraftGroup<TTarget> {
  return {
    kind: 'group',
    join: 'all',
    children: [
      {
        kind: 'predicate',
        field: field.key,
        operator: field.operators[0] ?? null,
        ...(field.kind === 'boolean' ? { operand: true } : {}),
      },
    ],
  };
}

function toggleNegatedId(current: ReadonlySet<string>, nodeId: string): ReadonlySet<string> {
  const next = new Set(current);
  if (next.has(nodeId)) next.delete(nodeId);
  else next.add(nodeId);
  return next;
}

function useDraftTreeState<TTarget extends ViewTarget>(
  filter: WorkViewFilterFor<TTarget> | null | undefined,
) {
  const nextIdentity = useRef(0);
  function allocateIdentity(): string {
    const id = `filter-node-${String(nextIdentity.current)}`;
    nextIdentity.current += 1;
    return id;
  }

  const initialEditor = useRef(seedEditor(filter, allocateIdentity));
  const [negatedNodeIds, setNegatedNodeIds] = useState<ReadonlySet<string>>(
    initialEditor.current.negatedNodeIds,
  );
  const [editor, setEditor] = useState(() => ({
    draft: initialEditor.current.draft,
    identity: initialEditor.current.identity,
  }));

  function resetToField(field: WorkViewFilterFieldMetadata<TTarget>): void {
    const nextDraft = buildSingleFieldDraft(field);
    setEditor({
      draft: nextDraft,
      identity: identityForDraft(nextDraft, allocateIdentity),
    });
    setNegatedNodeIds(new Set());
  }

  function onReplace(path: readonly number[], replacement: WorkViewFilterDraftFor<TTarget>): void {
    setEditor((current) => {
      const next = replaceDraft(current.draft, path, replacement);
      return next.kind === 'group' ? { ...current, draft: next } : current;
    });
  }

  function onAppend(path: readonly number[], child: WorkViewFilterDraftFor<TTarget>): void {
    const childIdentity = identityForDraft(child, allocateIdentity);
    setEditor((current) => ({
      draft: appendDraft(current.draft, path, child),
      identity: appendIdentity(current.identity, path, childIdentity),
    }));
  }

  function onNegate(nodeId: string): void {
    setNegatedNodeIds((current) => toggleNegatedId(current, nodeId));
  }

  function onRemove(path: readonly number[]): void {
    const removedIdentity = identityAtPath(editor.identity, path);
    const removedIds = removedIdentity ? collectIdentityIds(removedIdentity) : new Set<string>();
    setEditor((current) => ({
      draft: removeDraft(current.draft, path),
      identity: removeIdentity(current.identity, path),
    }));
    setNegatedNodeIds(
      (current) => new Set([...current].filter((nodeId) => !removedIds.has(nodeId))),
    );
  }

  return { editor, negatedNodeIds, resetToField, onReplace, onAppend, onNegate, onRemove };
}

function useFilterBuilderState<TTarget extends ViewTarget>({
  target,
  filter,
  open,
  onOpenChange,
}: FilterBuilderControllerOptions<TTarget>) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [advanced, setAdvanced] = useState(filter != null);
  const [query, setQuery] = useState('');
  const fieldButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const tree = useDraftTreeState(filter);

  const fields = useMemo(
    () =>
      workViewFilterFieldCatalog(target).filter((field) =>
        field.label.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [query, target],
  );
  const parsed = parseFilterDraft(
    target,
    tree.editor.draft,
    negatedPathsForIdentity(tree.editor.identity, tree.negatedNodeIds),
  );

  function onSelectField(field: WorkViewFilterFieldMetadata<TTarget>): void {
    tree.resetToField(field);
    setAdvanced(true);
  }

  return {
    actualOpen: open ?? internalOpen,
    setOpen: onOpenChange ?? setInternalOpen,
    advanced,
    setAdvanced,
    query,
    setQuery,
    fieldButtons,
    fields,
    parsed,
    onSelectField,
    ...tree,
  };
}

/** Build a searchable simple filter or a recursive all, any, and not formula from draft state. */
export function FilterBuilder<TTarget extends ViewTarget>(
  props: FilterBuilderProps<TTarget>,
): ReactElement {
  const { target, filter, timezone = LOCAL_TIMEZONE, open, onOpenChange, trigger, onApply } = props;
  const state = useFilterBuilderState({ target, filter, open, onOpenChange });

  return (
    <Popover open={state.actualOpen} onOpenChange={state.setOpen}>
      {trigger ? <PopoverTrigger asChild>{trigger}</PopoverTrigger> : null}
      <PopoverContent
        presentation="panel"
        width="xl"
        align="end"
        aria-label={`Filter ${labelTarget(target)}`}
      >
        {!state.advanced ? (
          <PropertySearchHeader
            query={state.query}
            fieldCount={state.fields.length}
            fieldButtons={state.fieldButtons}
            onQueryChange={state.setQuery}
          />
        ) : null}

        <PopoverBody inset="compact">
          {!state.advanced ? (
            <PropertyPickerList
              fields={state.fields}
              fieldButtons={state.fieldButtons}
              onSelectField={state.onSelectField}
            />
          ) : (
            <DraftEditor
              target={target}
              timezone={timezone}
              draft={state.editor.draft}
              identity={state.editor.identity}
              path={[]}
              negatedNodeIds={state.negatedNodeIds}
              facetResponse={props.facetResponse}
              facetLoading={props.facetLoading ?? false}
              facetHasMore={props.facetHasMore ?? false}
              facetLoadingMore={props.facetLoadingMore ?? false}
              facetError={props.facetError}
              onFacetLoadMore={props.onFacetLoadMore}
              onFacetRetry={props.onFacetRetry}
              onFacetRequest={props.onFacetRequest}
              onReplace={state.onReplace}
              onAppend={state.onAppend}
              onNegate={state.onNegate}
              onRemove={state.onRemove}
            />
          )}
        </PopoverBody>

        <FilterBuilderFooter
          advanced={state.advanced}
          canApply={state.parsed.success}
          onEnterAdvanced={() => {
            state.setAdvanced(true);
          }}
          onExitAdvanced={() => {
            state.setAdvanced(false);
          }}
          onApply={() => {
            if (!state.parsed.success) return;
            onApply(state.parsed.data);
            state.setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
