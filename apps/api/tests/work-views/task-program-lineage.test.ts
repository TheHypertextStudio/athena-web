/** Work views never follow a Program that belongs to another workspace, however a Task names it. */
import type * as DbModule from '@docket/db';
import { ProgramId } from '@docket/work/ids';
import { TaskWorkViewQueryRequest } from '@docket/work/work-view-contract';
import { beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';

import { queryWorkView } from '../../src/lib/work-views/query';
import { getDb, one, seedBaseOrg } from '../support/routes-harness';

type TaskRequest = z.output<typeof TaskWorkViewQueryRequest>;

function taskRequest(over: Partial<TaskRequest> = {}): TaskRequest {
  return TaskWorkViewQueryRequest.parse({
    target: 'task',
    definition: {
      version: 2,
      target: 'task',
      filter: null,
      arrangement: { groupBy: null, subGroupBy: null, orderBy: [] },
      presentation: {
        layout: 'list',
        properties: ['status', 'priority'],
        density: 'comfortable',
        showEmptyGroups: false,
      },
    },
    temporaryFilter: null,
    context: { kind: 'organization' },
    limit: 100,
    ...over,
  });
}

describe("a Task filed directly in another workspace's Program", () => {
  let schema: typeof DbModule;

  beforeAll(async () => {
    schema = await getDb();
  });

  async function seed(visibility: 'public' | 'private') {
    const rootOrg = await seedBaseOrg(schema.db, schema);
    const foreignOrg = await seedBaseOrg(schema.db, schema);
    const foreignProgram = one(
      await schema.db
        .insert(schema.program)
        .values({
          organizationId: foreignOrg.orgId,
          name: 'Foreign Program',
          status: 'active',
          statusId: foreignOrg.statusId('program', 'active'),
        })
        .returning({ id: schema.program.id }),
    );
    const task = one(
      await schema.db
        .insert(schema.task)
        .values({
          organizationId: rootOrg.orgId,
          teamId: rootOrg.teamId,
          title: 'Task in a foreign Program',
          state: 'todo',
          statusId: rootOrg.statusId('task', 'todo'),
          programId: foreignProgram.id,
          visibility,
        })
        .returning({ id: schema.task.id }),
    );
    const query = (request: TaskRequest) =>
      queryWorkView({
        database: schema.db,
        organizationId: rootOrg.orgId,
        actorId: rootOrg.humanActorId,
        request,
      });
    return { rootOrg, programId: ProgramId.parse(foreignProgram.id), taskId: task.id, query };
  }

  it('hides the Program from the row, the Program filter, and the Program page', async () => {
    const { programId, taskId, query } = await seed('public');

    const everything = await query(taskRequest());
    expect(everything.rows.find((row) => row.id === taskId)).toMatchObject({
      program: null,
      unfiled: true,
    });

    const filtered = await query(
      taskRequest({
        definition: {
          ...taskRequest().definition,
          filter: { kind: 'predicate', field: 'program', operator: 'is', operand: programId },
        },
      }),
    );
    expect(filtered.totalCount).toBe(0);

    const programPage = await query(taskRequest({ context: { kind: 'program', programId } }));
    expect(programPage.totalCount).toBe(0);
  });

  it('does not reveal a private Task through a grant on that Program', async () => {
    const { rootOrg, programId, query } = await seed('private');
    await schema.db.insert(schema.grant).values({
      organizationId: rootOrg.orgId,
      subjectKind: 'actor',
      subjectId: rootOrg.humanActorId,
      resourceKind: 'program',
      resourceId: programId,
      capabilities: ['view'],
      effect: 'allow',
      cascades: true,
      createdBy: rootOrg.humanActorId,
    });

    expect(await query(taskRequest())).toMatchObject({ totalCount: 0, rows: [] });
  });
});
