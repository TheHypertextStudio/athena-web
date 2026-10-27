import { describe, expect, it } from 'vitest';

import { planNotionAdoption } from '../src/notion/workspace/adoption';
import { workspacePolicy, workspaceSnapshot, workspaceSource } from './notion-workspace-fixtures';

describe('read-only Notion workspace adoption', () => {
  it('does not merge records or select a source because their names match', () => {
    const row = { pageId: 'page_one', title: 'Same name', lastEditedTime: null, inTrash: false };
    const snapshot = workspaceSnapshot({
      sources: [
        workspaceSource('source_tasks', {
          records: { state: 'complete', items: [row], nextCursor: null },
        }),
        workspaceSource('source_other', {
          records: { state: 'complete', items: [{ ...row, pageId: 'page_two' }], nextCursor: null },
        }),
      ],
    });
    const result = planNotionAdoption(snapshot, workspacePolicy({ selections: [] }));

    expect(result.bindings).toEqual([]);
    expect(result.selections).toEqual([]);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: 'source_selection_required' }),
    );
    expect(result.proposedChanges).toEqual([]);
    expect(result.status).toBe('needs_review');
  });

  it('preserves a page identity proved by existing provenance', () => {
    const snapshot = workspaceSnapshot({
      bindings: [
        {
          entityType: 'task',
          entityId: 'task_one',
          sourceId: 'source_tasks',
          pageId: 'page_one',
          origin: 'linked',
        },
      ],
    });

    expect(planNotionAdoption(snapshot, workspacePolicy()).bindings).toEqual([
      {
        entityType: 'task',
        entityId: 'task_one',
        sourceId: 'source_tasks',
        pageId: 'page_one',
        role: 'canonical',
        origin: 'linked',
      },
    ]);
  });

  it('requires a primary create destination when multiple sources are selected', () => {
    const snapshot = workspaceSnapshot({
      sources: [workspaceSource(), workspaceSource('source_other')],
    });
    const policy = workspacePolicy({
      selections: [
        { entityType: 'task', sourceIds: ['source_tasks', 'source_other'], primarySourceId: null },
      ],
    });
    const result = planNotionAdoption(snapshot, policy);

    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: 'primary_source_required', entityType: 'task' }),
    );
    expect(result.status).toBe('needs_review');
  });

  it.each(['partial', 'unavailable'] as const)(
    'keeps %s discovery distinct from an empty workspace',
    (state) => {
      const snapshot = workspaceSnapshot({ sourceDiscovery: state });
      const result = planNotionAdoption(snapshot, workspacePolicy());

      expect(result.issues).toContainEqual(
        expect.objectContaining({ code: 'discovery_incomplete' }),
      );
      expect(result.status).toBe('needs_review');
      expect(result.activation).toBe('disabled');
    },
  );

  it('preserves known bindings when source access is lost', () => {
    const snapshot = workspaceSnapshot({
      sources: [
        workspaceSource('source_tasks', { access: 'unavailable', schemaState: 'unavailable' }),
      ],
      bindings: [
        {
          entityType: 'task',
          entityId: 'task_one',
          sourceId: 'source_tasks',
          pageId: 'page_one',
          origin: 'mirror',
        },
      ],
    });
    const result = planNotionAdoption(snapshot, workspacePolicy());

    expect(result.bindings[0]?.pageId).toBe('page_one');
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code: 'source_unavailable', sourceId: 'source_tasks' }),
    );
    expect(result.proposedChanges).toEqual([]);
  });

  it('does not require an unsupported layout discovery API', () => {
    const result = planNotionAdoption(workspaceSnapshot(), workspacePolicy());

    expect(result.status).toBe('reviewable');
    expect(result.activation).toBe('disabled');
    expect(result.proposedChanges).toEqual([
      {
        type: 'adopt_source',
        entityType: 'task',
        sourceId: 'source_tasks',
        preserveExistingContent: true,
      },
    ]);
  });

  it('does not silently choose a canonical page among proven aliases', () => {
    const snapshot = workspaceSnapshot({
      sources: [workspaceSource(), workspaceSource('source_other')],
      bindings: [
        {
          entityType: 'task',
          entityId: 'task_one',
          sourceId: 'source_tasks',
          pageId: 'page_one',
          origin: 'linked',
        },
        {
          entityType: 'task',
          entityId: 'task_one',
          sourceId: 'source_other',
          pageId: 'page_two',
          origin: 'mirror',
        },
      ],
    });
    const policy = workspacePolicy({
      selections: [
        {
          entityType: 'task',
          sourceIds: ['source_tasks', 'source_other'],
          primarySourceId: 'source_tasks',
        },
      ],
    });
    const undecided = planNotionAdoption(snapshot, policy);
    expect(undecided.bindings.map((binding) => binding.role)).toEqual(['candidate', 'candidate']);
    expect(undecided.issues).toContainEqual(
      expect.objectContaining({ code: 'canonical_page_required' }),
    );

    const decided = planNotionAdoption(snapshot, {
      ...policy,
      canonicalPages: [{ entityType: 'task', entityId: 'task_one', pageId: 'page_two' }],
    });
    expect(decided.bindings.map(({ pageId, role }) => ({ pageId, role }))).toEqual([
      { pageId: 'page_one', role: 'alias' },
      { pageId: 'page_two', role: 'canonical' },
    ]);
  });

  it('blocks conflicting provenance and invalid cross-source selections', () => {
    const snapshot = workspaceSnapshot({
      bindings: [
        {
          entityType: 'task',
          entityId: 'task_one',
          sourceId: 'source_tasks',
          pageId: 'page_one',
          origin: 'linked',
        },
        {
          entityType: 'task',
          entityId: 'task_two',
          sourceId: 'source_tasks',
          pageId: 'page_one',
          origin: 'mirror',
        },
      ],
    });
    const result = planNotionAdoption(
      snapshot,
      workspacePolicy({
        selections: [{ entityType: 'project', sourceIds: ['missing'], primarySourceId: 'missing' }],
      }),
    );
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'binding_conflict' }));
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'unknown_source' }));
    expect(result.status).toBe('needs_review');
  });

  it.each([false, true])(
    'never adopts a canonical page outside the selected sources (explicit=%s)',
    (explicit) => {
      const snapshot = workspaceSnapshot({
        sources: [workspaceSource(), workspaceSource('source_other')],
        bindings: [
          {
            entityType: 'task',
            entityId: 'task_one',
            sourceId: 'source_other',
            pageId: 'page_other',
            origin: 'mirror',
          },
        ],
      });
      const policy = workspacePolicy({
        canonicalPages: explicit
          ? [{ entityType: 'task', entityId: 'task_one', pageId: 'page_other' }]
          : [],
      });
      const result = planNotionAdoption(snapshot, policy);
      expect(result.status).toBe('needs_review');
      expect(result.bindings).toContainEqual(
        expect.objectContaining({ pageId: 'page_other', role: 'candidate' }),
      );
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          code: explicit ? 'invalid_canonical_page' : 'canonical_page_required',
        }),
      );
    },
  );

  it('binds its fingerprint to content and policy, independently of discovery ordering/time', () => {
    const one = workspaceSnapshot({
      sources: [workspaceSource(), workspaceSource('source_other')],
    });
    const two = {
      ...one,
      capturedAt: '2026-10-27T13:00:00.000Z',
      sources: [...one.sources].reverse(),
    };
    const policy = workspacePolicy();
    const original = planNotionAdoption(one, policy);
    expect(planNotionAdoption(two, policy).fingerprint).toBe(original.fingerprint);
    expect(planNotionAdoption(one, { ...policy, revision: 2 }).fingerprint).not.toBe(
      original.fingerprint,
    );
    expect(original.fingerprint).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it('requires explicit home and audience review without treating discovery as activation', () => {
    const result = planNotionAdoption(
      workspaceSnapshot(),
      workspacePolicy({ audience: null, homePageId: null }),
    );
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['audience_required', 'home_required']),
    );
    expect(result.activation).toBe('disabled');
  });
});
