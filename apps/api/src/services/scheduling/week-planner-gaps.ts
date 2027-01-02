/** Gap-filling and declared-window subtraction helpers for the weekly planner. */
import type { AvailabilityWindowKind, WorkShape } from '@docket/planning/scheduling-contract';
import { workShapeProfile } from '@docket/planning/scheduling-contract';
import type { Interval, Span, SpanPool } from '@docket/planning/intervals';
import { spanMinutes } from '@docket/planning/intervals';

import type { PlannedBlock } from './week-planner';

/** The window kinds a shape will accept, preferred first. */
export function acceptableKinds(shape: WorkShape): readonly AvailabilityWindowKind[] {
  const profile = workShapeProfile(shape);
  return [profile.windowKind, ...profile.fallbackWindowKinds];
}

/**
 * Absorb the largest remaining holes with the shapes the person allowed to absorb slack.
 *
 * @remarks
 * Bounded by an iteration cap rather than trusting the pool to shrink: a shape whose minimum
 * exceeds every remaining hole would otherwise spin. Each pass takes the single longest hole of
 * a kind some eligible shape accepts; when no shape accepts the longest hole's kind, that kind
 * is retired and the pass moves on, so a field-only gap never blocks desk backfill.
 */
export function backfill(
  pool: SpanPool,
  blocks: PlannedBlock[],
  backfillShapes: readonly WorkShape[],
  maxUnplannedGapMinutes: number,
): void {
  const eligible = backfillShapes.filter((s) => workShapeProfile(s).backfillEligible);
  if (eligible.length === 0) return;

  const retiredKinds = new Set<AvailabilityWindowKind>();
  let rotation = 0;
  for (let guard = 0; guard < 500; guard += 1) {
    const candidate = pool.spans
      .filter((s) => !retiredKinds.has(s.kind))
      .reduce<Span | null>(
        (best, s) => (best === null || spanMinutes(s) > spanMinutes(best) ? s : best),
        null,
      );
    if (candidate === null) return;
    const candidateMinutes = spanMinutes(candidate);
    if (candidateMinutes <= maxUnplannedGapMinutes) return;

    const shapesForKind = eligible.filter((shape) =>
      acceptableKinds(shape).includes(candidate.kind),
    );
    if (shapesForKind.length === 0) {
      retiredKinds.add(candidate.kind);
      continue;
    }
    // Rotate so a week of leftovers is not one enormous writing block.
    const shape = shapesForKind[rotation % shapesForKind.length];
    rotation += 1;
    /* v8 ignore next -- @preserve defensive: the modulo index is always in range */
    if (shape === undefined) return;
    const profile = workShapeProfile(shape);
    if (candidateMinutes < profile.minMinutes) {
      retiredKinds.add(candidate.kind);
      continue;
    }
    const span = pool.takeLongest(profile.maxMinutes, profile.minMinutes, {
      kind: candidate.kind,
    });
    if (span === null) {
      retiredKinds.add(candidate.kind);
      continue;
    }
    blocks.push({
      key: `plan-${String(blocks.length)}`,
      shape,
      title: profile.label,
      date: span.date,
      start: span.start,
      end: span.end,
      organizationId: null,
      location: null,
      workPlaceId: null,
      attendees: [],
      commitmentId: null,
      anchorKey: null,
      anchorCalendarItemId: null,
      durationSource: 'fitted',
    });
  }
}

/**
 * Keep only the parts of inferred travel gaps that are not already declared availability.
 *
 * @remarks
 * Without this an inferred gap that happens to sit inside a declared desk window would be added
 * to the pool a second time, and the same minute could be handed out twice.
 */
export function subtractDeclared(inferred: readonly Span[], declared: readonly Interval[]): Span[] {
  if (inferred.length === 0) return [];
  const blockers = declared.map((s) => ({ start: s.start, end: s.end }));
  const out: Span[] = [];
  for (const span of inferred) {
    let cursor = span.start;
    const cuts = blockers
      .filter((b) => b.start < span.end && b.end > span.start)
      .sort((a, b) => a.start - b.start);
    for (const cut of cuts) {
      if (cut.start > cursor) out.push({ ...span, start: cursor, end: cut.start });
      cursor = Math.max(cursor, cut.end);
      if (cursor >= span.end) break;
    }
    if (cursor < span.end) out.push({ ...span, start: cursor, end: span.end });
  }
  return out.filter((s) => s.end > s.start);
}
