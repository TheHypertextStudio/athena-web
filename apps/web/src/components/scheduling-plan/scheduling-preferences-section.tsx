'use client';

/**
 * Weekly auto-scheduling preferences and work-shape taxonomy panel for Work schedule settings.
 */
import type {
  SchedulingPreferencesOut,
  WorkShape,
  WorkShapeProfile,
} from '@docket/planning/scheduling-contract';
import { InlineBanner } from '@docket/ui/components';
import { Button, Select, Stack, Surface, Switch, Text } from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import Link from '@/components/docket-link';
import { userErrorMessage } from '@/lib/problem';

import {
  useSchedulingPreferences,
  useUpdateSchedulingPreferences,
  useWorkShapes,
} from './use-schedule-plan';

const CADENCE_OPTIONS = [30, 60, 90, 120, 180, 240] as const;
const GAP_OPTIONS = [30, 45, 60, 90, 120] as const;

function AutoReorganizeToggle({
  checked,
  onChange,
}: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-4">
      <Stack gap={0}>
        <Text token="label-medium">Auto-reorganize on drift</Text>
        <Text token="body-small" tone="muted">
          Re-plan remaining blocks automatically when earlier commitments slip.
        </Text>
      </Stack>
      <Switch aria-label="Auto-reorganize on drift" checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function CadenceGapFields({
  cadence,
  maxGap,
  onCadenceChange,
  onMaxGapChange,
}: {
  readonly cadence: string;
  readonly maxGap: string;
  readonly onCadenceChange: (value: string) => void;
  readonly onMaxGapChange: (value: string) => void;
}): JSX.Element {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="flex flex-col gap-1">
        <span className="text-label-medium text-on-surface-variant">Check-in cadence</span>
        <Select
          aria-label="Check-in cadence"
          value={cadence}
          onChange={(event) => {
            onCadenceChange(event.target.value);
          }}
        >
          {CADENCE_OPTIONS.map((minutes) => (
            <option key={minutes} value={String(minutes)}>
              Every {minutes} min
            </option>
          ))}
        </Select>
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-label-medium text-on-surface-variant">Maximum unplanned gap</span>
        <Select
          aria-label="Maximum unplanned gap"
          value={maxGap}
          onChange={(event) => {
            onMaxGapChange(event.target.value);
          }}
        >
          {GAP_OPTIONS.map((minutes) => (
            <option key={minutes} value={String(minutes)}>
              Up to {minutes} min
            </option>
          ))}
        </Select>
      </label>
    </div>
  );
}

function BackfillShapesSelector({
  eligibleShapes,
  backfillShapes,
  onToggle,
}: {
  readonly eligibleShapes: readonly WorkShapeProfile[];
  readonly backfillShapes: readonly WorkShape[];
  readonly onToggle: (shape: WorkShape) => void;
}): JSX.Element | null {
  if (eligibleShapes.length === 0) return null;
  return (
    <Stack gap={2}>
      <Text token="label-medium" tone="muted">
        Backfill work shapes
      </Text>
      <div className="flex flex-wrap gap-2">
        {eligibleShapes.map((shape) => {
          const selected = backfillShapes.includes(shape.shape);
          return (
            <Button
              key={shape.shape}
              type="button"
              controlSize="sm"
              variant={selected ? 'secondary' : 'ghost'}
              aria-pressed={selected}
              onClick={() => {
                onToggle(shape.shape);
              }}
            >
              {shape.label}
            </Button>
          );
        })}
      </div>
    </Stack>
  );
}

function SchedulingPreferencesForm({
  prefs,
  shapes,
}: {
  readonly prefs: SchedulingPreferencesOut;
  readonly shapes: readonly WorkShapeProfile[];
}): JSX.Element {
  const save = useUpdateSchedulingPreferences();
  const [autoReorganize, setAutoReorganize] = useState(prefs.autoReorganizeOnDrift);
  const [cadence, setCadence] = useState(String(prefs.checkInCadenceMinutes));
  const [maxGap, setMaxGap] = useState(String(prefs.maxUnplannedGapMinutes));
  const [backfillShapes, setBackfillShapes] = useState<readonly WorkShape[]>(prefs.backfillShapes);
  const [savedNotice, setSavedNotice] = useState(false);

  const toggleBackfill = (shape: WorkShape): void => {
    setSavedNotice(false);
    setBackfillShapes((cur) =>
      cur.includes(shape) ? cur.filter((item) => item !== shape) : [...cur, shape],
    );
  };

  const handleSave = (): void => {
    setSavedNotice(false);
    save.mutate(
      {
        autoReorganizeOnDrift: autoReorganize,
        checkInCadenceMinutes: Number(cadence),
        maxUnplannedGapMinutes: Number(maxGap),
        backfillShapes: [...backfillShapes],
      },
      {
        onSuccess: () => {
          setSavedNotice(true);
        },
      },
    );
  };

  return (
    <Stack gap={4}>
      {save.error ? (
        <InlineBanner tone="critical" title="Could not save weekly planning rules">
          {userErrorMessage(save.error, 'Could not save your weekly scheduling preferences.')}
        </InlineBanner>
      ) : null}
      <AutoReorganizeToggle
        checked={autoReorganize}
        onChange={(checked) => {
          setSavedNotice(false);
          setAutoReorganize(checked);
        }}
      />
      <CadenceGapFields
        cadence={cadence}
        maxGap={maxGap}
        onCadenceChange={(v) => {
          setSavedNotice(false);
          setCadence(v);
        }}
        onMaxGapChange={(v) => {
          setSavedNotice(false);
          setMaxGap(v);
        }}
      />
      <BackfillShapesSelector
        eligibleShapes={shapes.filter((shape) => shape.backfillEligible)}
        backfillShapes={backfillShapes}
        onToggle={toggleBackfill}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="sm" disabled={save.isPending} onClick={handleSave}>
          {save.isPending ? 'Saving…' : 'Save planning rules'}
        </Button>
        {savedNotice ? (
          <Text token="body-small" tone="muted">
            Weekly planning rules saved.
          </Text>
        ) : null}
      </div>
    </Stack>
  );
}

/** Editable weekly auto-scheduling preferences and work-shape overview. */
export function SchedulingPreferencesSection(): JSX.Element | null {
  const prefsQ = useSchedulingPreferences();
  const shapesQ = useWorkShapes();
  const prefs = prefsQ.data;
  const shapes = shapesQ.data?.shapes ?? [];

  if (prefsQ.isError && shapesQ.isError) return null;

  const prefsKey = prefs
    ? JSON.stringify([
        prefs.autoReorganizeOnDrift,
        prefs.checkInCadenceMinutes,
        prefs.maxUnplannedGapMinutes,
        prefs.backfillShapes,
      ])
    : 'none';

  return (
    <Surface tone="card" className="p-5">
      <Stack gap={4}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <Stack gap={1}>
            <Text as="h2" token="title-medium">
              Weekly planning rules
            </Text>
            <Text token="body-small" tone="muted">
              Configure check-in cadence, gap thresholds, and backfill work shapes used when
              generating your weekly plan.
            </Text>
          </Stack>
          <Button variant="ghost" controlSize="sm" asChild>
            <Link href="/plan">Open weekly plan</Link>
          </Button>
        </div>

        {prefsQ.isError ? (
          <InlineBanner tone="critical" title="Could not load scheduling preferences">
            {userErrorMessage(prefsQ.error, 'Could not load your scheduling setup.')}
          </InlineBanner>
        ) : null}

        {prefs ? <SchedulingPreferencesForm key={prefsKey} prefs={prefs} shapes={shapes} /> : null}

        {shapes.length > 0 ? (
          <Stack gap={2}>
            <Text token="label-medium" tone="muted">
              Work shapes
            </Text>
            <div className="grid gap-2 sm:grid-cols-2">
              {shapes.map((shape) => (
                <Surface key={shape.shape} tone="well" shape="small" className="px-3 py-2">
                  <Text token="label-medium">{shape.label}</Text>
                  <Text token="body-small" tone="muted">
                    {shape.windowKind} · {shape.defaultMinutes} min (
                    {shape.placement.replaceAll('_', ' ')})
                  </Text>
                </Surface>
              ))}
            </div>
          </Stack>
        ) : null}
      </Stack>
    </Surface>
  );
}
