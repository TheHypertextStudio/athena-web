'use client';

/**
 * Structured diff renderer for agent session `action.diff` payloads.
 *
 * @remarks
 * Replaces raw `JSON.stringify` `<pre>` dumps with Docket's shared `FieldDiff` components when an
 * action carries field changes, before/after objects, or a unified patch string.
 */
import { FieldDiff } from '@docket/ui/components';
import { cn } from '@docket/ui/lib/utils';
import { Surface } from '@docket/ui/primitives';
import type { JSX } from 'react';

/** Props for {@link ActionDiffView}. */
export interface ActionDiffViewProps {
  /** Arbitrary stored diff payload attached to an agent action. */
  readonly diff: unknown;
  readonly className?: string | undefined;
}

interface StructuredChange {
  readonly field: string;
  readonly label?: string | undefined;
  readonly from: string | readonly string[] | null;
  readonly to: string | readonly string[] | null;
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function formatFieldLabel(field: string): string {
  const spaced = field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function normalizeDiffValue(value: unknown): string | readonly string[] | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.length > 0 ? value : null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((item): item is string => typeof item === 'string')) {
    return value;
  }
  return JSON.stringify(value, null, 2);
}

function parseChangeItem(item: unknown): StructuredChange | null {
  if (!isPlainObject(item) || typeof item['field'] !== 'string') return null;
  const hasFromTo = 'from' in item || 'to' in item;
  const hasBeforeAfter = 'before' in item || 'after' in item;
  if (!hasFromTo && !hasBeforeAfter) return null;
  return {
    field: item['field'],
    label: typeof item['label'] === 'string' ? item['label'] : undefined,
    from: normalizeDiffValue(hasFromTo ? item['from'] : item['before']),
    to: normalizeDiffValue(hasFromTo ? item['to'] : item['after']),
  };
}

function parseChangeArray(diff: unknown): StructuredChange[] | null {
  if (!Array.isArray(diff) || diff.length === 0) return null;
  const parsed: StructuredChange[] = [];
  for (const item of diff) {
    const change = parseChangeItem(item);
    if (!change) return null;
    parsed.push(change);
  }
  return parsed;
}

function parseBeforeAfterPair(
  diff: unknown,
): { readonly before: unknown; readonly after: unknown } | null {
  if (!isPlainObject(diff)) return null;
  const keys = Object.keys(diff);
  if (keys.length === 2 && 'before' in diff && 'after' in diff) {
    return { before: diff['before'], after: diff['after'] };
  }
  if (keys.length === 2 && 'from' in diff && 'to' in diff) {
    return { before: diff['from'], after: diff['to'] };
  }
  return null;
}

function isUnifiedDiffString(value: string): boolean {
  const lines = value.split(/\r?\n/);
  if (lines.length < 2) return false;
  return lines.some((line) => /^(?:@@|\+[^+]|-[^-])/.test(line));
}

interface UnifiedPatchViewProps {
  readonly patch: string;
}

function UnifiedPatchView({ patch }: UnifiedPatchViewProps): JSX.Element {
  const lines = patch.split(/\r?\n/);
  return (
    <Surface tone="card" shape="small" pad="none" className="max-h-60 overflow-auto py-1">
      {lines.map((line, index) => {
        const isHunk = line.startsWith('@@');
        const isAdded = line.startsWith('+') && !line.startsWith('+++');
        const isRemoved = line.startsWith('-') && !line.startsWith('---');
        return (
          <div
            key={index}
            className={cn(
              'text-body-medium px-2.5 py-0.5 font-mono [overflow-wrap:anywhere] whitespace-pre-wrap',
              isAdded && 'bg-diff-added-container text-diff-on-added-container',
              isRemoved && 'bg-diff-removed-container text-diff-on-removed-container',
              isHunk && 'text-on-surface-variant text-label-medium',
              !isAdded && !isRemoved && !isHunk && 'text-on-surface-variant',
            )}
          >
            {line.length > 0 ? line : '\u00A0'}
          </div>
        );
      })}
    </Surface>
  );
}

interface ChangeListViewProps {
  readonly changes: readonly StructuredChange[];
}

function ChangeListView({ changes }: ChangeListViewProps): JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {changes.map((change, index) => (
        <FieldDiff
          key={`${change.field}:${String(index)}`}
          field={change.field}
          label={change.label ?? formatFieldLabel(change.field)}
          from={change.from}
          to={change.to}
          surfaceTone="card"
        />
      ))}
    </div>
  );
}

interface ObjectChangesProps {
  readonly before: Readonly<Record<string, unknown>>;
  readonly after: Readonly<Record<string, unknown>>;
}

function ObjectChanges({ before, after }: ObjectChangesProps): JSX.Element {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const changes: StructuredChange[] = [];
  for (const key of keys) {
    if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) continue;
    changes.push({
      field: key,
      from: normalizeDiffValue(before[key]),
      to: normalizeDiffValue(after[key]),
    });
  }
  if (changes.length === 0) {
    return <p className="text-body-medium text-on-surface-variant">No field changes recorded.</p>;
  }
  return <ChangeListView changes={changes} />;
}

interface KeyValueSummaryProps {
  readonly record: Readonly<Record<string, unknown>>;
}

function KeyValueSummary({ record }: KeyValueSummaryProps): JSX.Element {
  return (
    <Surface tone="card" shape="small" pad="comfortable" className="max-h-60 overflow-auto">
      <dl className="text-body-medium grid gap-2">
        {Object.entries(record).map(([key, value]) => (
          <div key={key} className="grid gap-1 sm:grid-cols-[8rem_minmax(0,1fr)]">
            <dt className="text-label-medium text-on-surface-variant truncate">
              {formatFieldLabel(key)}
            </dt>
            <dd className="text-on-surface min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap">
              {value === null || value === undefined
                ? 'Not set'
                : typeof value === 'string'
                  ? value
                  : JSON.stringify(value, null, 2)}
            </dd>
          </div>
        ))}
      </dl>
    </Surface>
  );
}

/**
 * Renders an agent action's `diff` payload using structured Docket diffs whenever possible.
 */
export function ActionDiffView({ diff, className }: ActionDiffViewProps): JSX.Element | null {
  if (diff === undefined || diff === null) return null;

  const changeArray = parseChangeArray(diff);
  if (changeArray) {
    return (
      <div className={className}>
        <ChangeListView changes={changeArray} />
      </div>
    );
  }

  const pair = parseBeforeAfterPair(diff);
  if (pair) {
    if (isPlainObject(pair.before) && isPlainObject(pair.after)) {
      return (
        <div className={className}>
          <ObjectChanges before={pair.before} after={pair.after} />
        </div>
      );
    }
    return (
      <div className={className}>
        <FieldDiff
          from={normalizeDiffValue(pair.before)}
          to={normalizeDiffValue(pair.after)}
          surfaceTone="card"
        />
      </div>
    );
  }

  if (typeof diff === 'string') {
    if (isUnifiedDiffString(diff)) {
      return (
        <div className={className}>
          <UnifiedPatchView patch={diff} />
        </div>
      );
    }
    return (
      <Surface
        tone="card"
        shape="small"
        pad="comfortable"
        className={cn(
          'text-body-medium text-on-surface max-h-60 overflow-auto [overflow-wrap:anywhere] whitespace-pre-wrap',
          className,
        )}
      >
        {diff}
      </Surface>
    );
  }

  if (isPlainObject(diff)) {
    return (
      <div className={className}>
        <KeyValueSummary record={diff} />
      </div>
    );
  }

  return (
    <Surface
      tone="card"
      shape="small"
      pad="comfortable"
      className={cn('max-h-60 overflow-auto', className)}
    >
      <pre className="text-body-medium text-on-surface-variant font-mono whitespace-pre-wrap">
        {JSON.stringify(diff, null, 2)}
      </pre>
    </Surface>
  );
}
