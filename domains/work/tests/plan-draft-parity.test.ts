import { describe, expect, it } from 'vitest';

import {
  EMPTY_PLAN_DOCUMENT,
  PlanOpError,
  applyPlanOps,
  planCommitCounts,
  planCounts,
  planNode,
} from '../src/plan-draft';
import type { PlanOpEnvironment } from '../src/plan-draft';
import type { ActorId, TeamId } from '@docket/identity-access/ids';
import type { CycleId, TemplateId, WorkTypeVersionId } from '../src/ids';
import type { TemplateDraft } from '../src/contracts/template';

const EMPTY_ENV: PlanOpEnvironment = { templatePayload: () => undefined };

describe('plan-draft parity', () => {
  it('supports standalone and multi-initiative programs, milestones, and tasks under program or milestone', () => {
    const doc = applyPlanOps(
      EMPTY_PLAN_DOCUMENT,
      [
        { op: 'upsert_node', node: { ref: 'i1', kind: 'initiative', fields: { title: 'I1' } } },
        { op: 'upsert_node', node: { ref: 'i2', kind: 'initiative', fields: { title: 'I2' } } },
        {
          op: 'upsert_node',
          node: {
            ref: 'prog',
            kind: 'program',
            parentRef: null,
            initiativeRefs: ['i1', 'i2'],
            fields: {
              title: 'Standalone Program',
              teamId: 'team_1' as TeamId,
              updateCadence: 'weekly',
            },
          },
        },
        {
          op: 'upsert_node',
          node: {
            ref: 'proj',
            kind: 'project',
            parentRef: 'prog',
            fields: {
              title: 'Project',
              startDate: '2026-05-01',
              startDateResolution: 'month',
              targetDate: '2026-06-30',
              targetDateResolution: 'quarter',
            },
          },
        },
        {
          op: 'upsert_node',
          node: {
            ref: 'm1',
            kind: 'milestone',
            parentRef: 'proj',
            fields: { title: 'Beta', targetDate: '2026-05-15', sort: 0 },
          },
        },
        {
          op: 'upsert_node',
          node: {
            ref: 't_prog',
            kind: 'task',
            parentRef: 'prog',
            fields: { title: 'Program task' },
          },
        },
        {
          op: 'upsert_node',
          node: {
            ref: 't_ms',
            kind: 'task',
            parentRef: 'm1',
            fields: {
              title: 'Milestone task',
              summary: 'One line',
              delegateId: 'actor_agent' as ActorId,
              cycleId: 'cyc_1' as CycleId,
              milestoneRef: 'm1',
              estimate: 3,
              estimateMinutes: 90,
            },
          },
        },
      ],
      EMPTY_ENV,
    );
    expect(planNode(doc, 'prog')?.parentRef).toBeNull();
    expect(planNode(doc, 'prog')?.initiativeRefs).toEqual(['i1', 'i2']);
    expect(planNode(doc, 'm1')?.kind).toBe('milestone');
    expect(planNode(doc, 't_prog')?.parentRef).toBe('prog');
    expect(planNode(doc, 't_ms')?.fields.estimateMinutes).toBe(90);
    expect(planCounts(doc)).toEqual({
      initiatives: 2,
      programs: 1,
      milestones: 1,
      projects: 1,
      tasks: 2,
      draft: 7,
    });
    expect(
      planCommitCounts(doc, [
        { ref: 'i1', kind: 'initiative', id: '1', created: true },
        { ref: 'prog', kind: 'program', id: '2', created: true },
        { ref: 'proj', kind: 'project', id: '3', created: true },
        { ref: 'm1', kind: 'milestone', id: '4', created: true },
        { ref: 't_ms', kind: 'task', id: '5', created: true },
      ]),
    ).toEqual({
      initiatives: 1,
      programs: 1,
      projects: 1,
      milestones: 1,
      tasks: 1,
      subtasks: 0,
    });
  });

  it('rejects urgent priority on initiatives and backwards task dates immediately', () => {
    expect(() =>
      applyPlanOps(
        EMPTY_PLAN_DOCUMENT,
        [
          {
            op: 'upsert_node',
            node: { ref: 'i1', kind: 'initiative', fields: { title: 'Init', priority: 'urgent' } },
          },
        ],
        EMPTY_ENV,
      ),
    ).toThrow(PlanOpError);

    expect(() =>
      applyPlanOps(
        EMPTY_PLAN_DOCUMENT,
        [
          { op: 'upsert_node', node: { ref: 'i1', kind: 'initiative', fields: { title: 'I' } } },
          {
            op: 'upsert_node',
            node: { ref: 'p1', kind: 'project', parentRef: 'i1', fields: { title: 'P' } },
          },
          {
            op: 'upsert_node',
            node: {
              ref: 't1',
              kind: 'task',
              parentRef: 'p1',
              fields: { title: 'T', startDate: '2026-05-20', dueDate: '2026-05-10' },
            },
          },
        ],
        EMPTY_ENV,
      ),
    ).toThrow(PlanOpError);
  });

  it('supports canonical relates_to and acyclic single-parent nested_under edges', () => {
    const doc = applyPlanOps(
      EMPTY_PLAN_DOCUMENT,
      [
        { op: 'upsert_node', node: { ref: 'i1', kind: 'initiative', fields: { title: 'Parent' } } },
        { op: 'upsert_node', node: { ref: 'i2', kind: 'initiative', fields: { title: 'Child' } } },
        {
          op: 'upsert_node',
          node: { ref: 'p1', kind: 'project', parentRef: 'i1', fields: { title: 'P' } },
        },
        {
          op: 'upsert_node',
          node: { ref: 't_b', kind: 'task', parentRef: 'p1', fields: { title: 'B' } },
        },
        {
          op: 'upsert_node',
          node: { ref: 't_a', kind: 'task', parentRef: 'p1', fields: { title: 'A' } },
        },
        { op: 'add_edge', fromRef: 't_b', toRef: 't_a', kind: 'relates_to' },
        { op: 'add_edge', fromRef: 't_a', toRef: 't_b', kind: 'relates_to' },
        { op: 'add_edge', fromRef: 'i2', toRef: 'i1', kind: 'nested_under' },
      ],
      EMPTY_ENV,
    );
    expect(doc.edges).toEqual([
      { fromRef: 't_a', toRef: 't_b', kind: 'relates_to' },
      { fromRef: 'i2', toRef: 'i1', kind: 'nested_under' },
    ]);
    expect(() =>
      applyPlanOps(
        doc,
        [{ op: 'add_edge', fromRef: 'i1', toRef: 'i2', kind: 'nested_under' }],
        EMPTY_ENV,
      ),
    ).toThrow(PlanOpError);
  });

  it('clears optional fields when null is passed to set_fields', () => {
    const seeded = applyPlanOps(
      EMPTY_PLAN_DOCUMENT,
      [
        {
          op: 'upsert_node',
          node: {
            ref: 'i1',
            kind: 'initiative',
            fields: {
              title: 'Init',
              summary: 'One line',
              description: 'Body',
              status: 'active',
              priority: 'high',
              health: 'on_track',
              updateCadence: 'weekly',
            },
          },
        },
      ],
      EMPTY_ENV,
    );
    const cleared = applyPlanOps(
      seeded,
      [
        {
          op: 'set_fields',
          ref: 'i1',
          fields: {
            summary: null,
            description: null,
            status: null,
            priority: null,
            health: null,
            updateCadence: null,
          },
        },
      ],
      EMPTY_ENV,
    );
    expect(planNode(cleared, 'i1')?.fields).toEqual({ title: 'Init' });
  });

  it('copies priority on project templates and summary/state/estimate/estimateMinutes on task templates', () => {
    const env: PlanOpEnvironment = {
      templatePayload: (id) => {
        if (id === 'tpl_proj') {
          return {
            targetType: 'project',
            name: 'Launch',
            priority: 'high',
            description: '# Plan',
          } as TemplateDraft;
        }
        if (id === 'tpl_task') {
          return {
            targetType: 'task',
            title: 'Bug',
            summary: 'Repro steps',
            state: 'in_progress',
            estimate: 2,
            estimateMinutes: 45,
            description: '# Repro',
          } as TemplateDraft;
        }
        return undefined;
      },
    };
    const doc = applyPlanOps(
      EMPTY_PLAN_DOCUMENT,
      [
        { op: 'upsert_node', node: { ref: 'i1', kind: 'initiative', fields: { title: 'I' } } },
        {
          op: 'upsert_node',
          node: { ref: 'p1', kind: 'project', parentRef: 'i1', fields: { title: 'P' } },
        },
        { op: 'apply_template', ref: 'p1', templateId: 'tpl_proj' as TemplateId },
        {
          op: 'upsert_node',
          node: { ref: 't1', kind: 'task', parentRef: 'p1', fields: { title: 'T' } },
        },
        { op: 'apply_template', ref: 't1', templateId: 'tpl_task' as TemplateId },
        {
          op: 'set_checks',
          ref: 't1',
          checks: [{ field: 'dueDate', note: 'Confirm target due date' }],
        },
      ],
      env,
    );
    expect(planNode(doc, 'p1')?.fields.priority).toBe('high');
    expect(planNode(doc, 't1')?.fields).toMatchObject({
      summary: 'Repro steps',
      status: 'in_progress',
      estimate: 2,
      estimateMinutes: 45,
      description: '# Repro',
    });
    expect(planNode(doc, 't1')?.checks).toEqual([
      { field: 'dueDate', note: 'Confirm target due date' },
    ]);
  });

  it('covers date bounds, undefined patch skips, subtask counts, milestone cleanup, and edge rules', () => {
    expect(() =>
      applyPlanOps(
        EMPTY_PLAN_DOCUMENT,
        [
          {
            op: 'upsert_node',
            node: { ref: 't_bad', kind: 'task', fields: { title: 'Bad', startDate: '1900-01-01' } },
          },
        ],
        EMPTY_ENV,
      ),
    ).toThrow(PlanOpError);

    expect(() =>
      applyPlanOps(
        EMPTY_PLAN_DOCUMENT,
        [
          {
            op: 'upsert_node',
            node: { ref: 't_bad', kind: 'task', fields: { title: 'Bad', dueDate: '2300-01-01' } },
          },
        ],
        EMPTY_ENV,
      ),
    ).toThrow(PlanOpError);

    const doc = applyPlanOps(
      EMPTY_PLAN_DOCUMENT,
      [
        { op: 'upsert_node', node: { ref: 'i1', kind: 'initiative', fields: { title: 'Init' } } },
        {
          op: 'upsert_node',
          node: { ref: 'p1', kind: 'project', parentRef: 'i1', fields: { title: 'Project' } },
        },
        {
          op: 'upsert_node',
          node: { ref: 'm1', kind: 'milestone', parentRef: 'p1', fields: { title: 'M1' } },
        },
        {
          op: 'upsert_node',
          node: {
            ref: 't1',
            kind: 'task',
            parentRef: 'p1',
            templateId: 'tpl_a' as TemplateId,
            workTypeVersionId: 'wtv_1' as WorkTypeVersionId,
            fields: { title: 'Parent task', milestoneRef: 'm1', summary: undefined },
          },
        },
        {
          op: 'upsert_node',
          node: { ref: 't2', kind: 'task', parentRef: 't1', fields: { title: 'Subtask' } },
        },
        {
          op: 'upsert_node',
          node: {
            ref: 't1',
            kind: 'task',
            templateId: 'tpl_b' as TemplateId,
            fields: { title: 'Parent task updated' },
          },
        },
        { op: 'remove_node', ref: 'm1' },
      ],
      EMPTY_ENV,
    );
    expect(planNode(doc, 't1')?.workTypeVersionId).toBeUndefined();
    expect(planNode(doc, 't1')?.fields.milestoneRef).toBeNull();
    expect(
      planCommitCounts(doc, [
        { ref: 't1', kind: 'task', id: '1', created: true },
        { ref: 't2', kind: 'task', id: '2', created: true },
      ]),
    ).toEqual({
      initiatives: 0,
      programs: 0,
      projects: 0,
      milestones: 0,
      tasks: 1,
      subtasks: 1,
    });

    expect(() =>
      applyPlanOps(
        doc,
        [{ op: 'add_edge', kind: 'relates_to', fromRef: 'p1', toRef: 't1' }],
        EMPTY_ENV,
      ),
    ).toThrow(PlanOpError);

    expect(() =>
      applyPlanOps(
        doc,
        [{ op: 'add_edge', kind: 'nested_under', fromRef: 'p1', toRef: 't1' }],
        EMPTY_ENV,
      ),
    ).toThrow(PlanOpError);

    const confirmedParent = {
      ...doc,
      nodes: doc.nodes.map((n) => (n.ref === 't2' ? { ...n, status: 'confirmed' as const } : n)),
    };
    expect(() =>
      applyPlanOps(confirmedParent, [{ op: 'remove_node', ref: 't1' }], EMPTY_ENV),
    ).toThrow(PlanOpError);
  });
});
