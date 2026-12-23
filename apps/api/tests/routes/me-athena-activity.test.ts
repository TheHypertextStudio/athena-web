/**
 * `toPersonalActivityOut` — the owner-safe activity projection.
 *
 * @remarks
 * Pure function, no database: every activity `type`/`body` shape it redacts and bounds is
 * exercised directly, rather than indirectly through whichever route happens to touch it.
 */
import { describe, expect, it } from 'vitest';

import { toPersonalActivityOut } from '../../src/routes/me-athena-activity';
import type { ActivityRow } from '../../src/routes/agent-session-helpers';

function row(overrides: Partial<ActivityRow> & Pick<ActivityRow, 'type' | 'body'>): ActivityRow {
  return {
    id: 'activity-fixture',
    sessionId: 'session-fixture',
    organizationId: null,
    approvalStatus: null,
    proposalGroupId: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('toPersonalActivityOut', () => {
  it('projects the complete native comment separately from bounded diagnostic input', () => {
    const body = 'Remaining work. '.repeat(400);
    const out = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: 'comment',
            summary: 'Post a comment',
            toolCall: {
              connection: 'docket',
              tool: 'comment',
              toolUseId: 'comment_fixture',
              input: {
                body,
                orgId: 'org_1',
                subjectId: 'task_1',
                subjectType: 'task',
                apiKey: 'secret',
              },
            },
          },
        },
      }),
    );
    expect(out.body['action']).toMatchObject({
      commentPreview: {
        body,
        orgId: 'org_1',
        subjectId: 'task_1',
        subjectType: 'task',
        truncated: false,
        redacted: false,
      },
      toolCall: { input: { body: body.slice(0, 512), apiKey: '[redacted]' } },
    });
    expect((out.body['action'] as Record<string, unknown>)['commentPreview']).not.toHaveProperty(
      'apiKey',
    );
  });

  it.each([
    {
      body: 'x'.repeat(65_537),
      expected: { body: 'x'.repeat(65_536), truncated: true, redacted: false },
    },
    { body: 'Bearer abc.def-ghi', expected: { body: '', truncated: false, redacted: true } },
  ])('marks a bounded or redacted native comment explicitly', ({ body, expected }) => {
    const out = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: 'comment',
            summary: 'Post a comment',
            toolCall: {
              connection: 'docket',
              tool: 'comment',
              toolUseId: 'comment_fixture',
              input: { body },
            },
          },
        },
      }),
    );
    expect(out.body['action']).toMatchObject({ commentPreview: expected });
  });

  it('does not project an external tool named comment as a native comment', () => {
    const out = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: 'comment',
            summary: 'Post a comment',
            toolCall: {
              connection: 'support',
              tool: 'comment',
              toolUseId: 'comment_fixture',
              input: { body: 'Reply', recipient: 'customer' },
            },
          },
        },
      }),
    );
    expect(out.body['action']).not.toHaveProperty('commentPreview');
  });

  it('maps an error activity to the fixed failure copy', () => {
    const out = toPersonalActivityOut(row({ type: 'error', body: {} }));
    expect(out.body).toEqual({ text: 'Athena could not complete this step.' });
  });

  it('shows a Docket-owned explanation for a Lattice assignment failure', () => {
    const out = toPersonalActivityOut(
      row({
        type: 'error',
        body: { source: 'lattice', code: 'work_expired', text: 'Untrusted relay details' },
      }),
    );
    expect(out.body).toEqual({
      text: 'Athena stopped because the chosen computer did not answer in time.',
    });
  });

  it('hides unknown Lattice failure details', () => {
    const out = toPersonalActivityOut(
      row({ type: 'error', body: { source: 'lattice', code: 'unexpected', text: 'secret' } }),
    );
    expect(out.body).toEqual({ text: 'Athena could not complete this step.' });
  });

  it('falls back to a generic line when a response has no text, and omits a non-user author', () => {
    const out = toPersonalActivityOut(row({ type: 'response', body: { text: '   ' } }));
    expect(out.body).toEqual({ text: 'Athena updated this work.' });
  });

  it('keeps the author flag only when the response author is the user', () => {
    const out = toPersonalActivityOut(
      row({ type: 'response', body: { text: 'Done', author: 'user' } }),
    );
    expect(out.body).toEqual({ text: 'Done', author: 'user' });
  });

  it('drops elicitation options entirely when the field is missing or not an array', () => {
    const out = toPersonalActivityOut(row({ type: 'elicitation', body: {} }));
    expect(out.body).toEqual({ text: 'Athena needs your answer.' });
  });

  it('keeps only well-formed elicitation options and drops incomplete ones', () => {
    const out = toPersonalActivityOut(
      row({
        type: 'elicitation',
        body: {
          text: 'Pick one',
          options: [
            { id: 'a', label: 'Option A' },
            { id: 'b' }, // no label — dropped
            { label: 'No id' }, // no id — dropped
            'not-an-object', // not a record — dropped
          ],
        },
      }),
    );
    expect(out.body).toEqual({
      text: 'Pick one',
      options: [{ id: 'a', label: 'Option A' }],
    });
  });

  it('omits the options field entirely when every option was dropped', () => {
    const out = toPersonalActivityOut(
      row({ type: 'elicitation', body: { text: 'Pick one', options: [{ id: 'a' }] } }),
    );
    expect(out.body).toEqual({ text: 'Pick one' });
  });

  it('returns an empty action when the body carries no action payload', () => {
    const out = toPersonalActivityOut(row({ type: 'action', body: {} }));
    expect(out.body).toEqual({
      action: { summary: 'Update your work' },
    });
  });

  it('redacts secret-shaped values and truncates deep/oversized technical input', () => {
    const out = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: 42 as unknown as string, // non-string kind is dropped, not stringified
            summary: 'Sync the calendar',
            toolCall: {
              connection: 7 as unknown as string, // non-string, dropped
              tool: 'calendar.sync',
              toolUseId: 'tu_1',
              input: {
                apiKey: 'sk-abcdef012345',
                note: 'Bearer abc.def-ghi',
                nested: { deeper: { deepest: { tooDeep: { value: 1 } } } },
                items: [1, 2, 3],
                ok: true,
                blank: null,
                // Anything that is neither a JS primitive, array, nor plain object — a function
                // is the simplest such value — falls to the '[unsupported]' catch-all.
                weird: (() => 'unreachable') as unknown,
              },
            },
          },
        },
      }),
    );
    const body = out.body as {
      action: { kind?: string; toolCall: { connection?: string; tool: string; input: unknown } };
    };
    expect(body.action.kind).toBeUndefined();
    expect(body.action.toolCall.connection).toBeUndefined();
    expect(body.action.toolCall.tool).toBe('calendar.sync');
    expect(body.action.toolCall.input).toMatchObject({
      apiKey: '[redacted]',
      note: '[redacted]',
      nested: { deeper: { deepest: '[truncated]' } },
      items: [1, 2, 3],
      ok: true,
      blank: null,
      weird: '[unsupported]',
    });
  });

  it('reports a failed result distinctly from a completed one', () => {
    const failed = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: undefined as unknown as string,
            summary: 'Ship it',
            result: { content: 'raw', isError: true },
          },
        },
      }),
    );
    expect(failed.body).toEqual({
      action: {
        summary: 'Ship it',
        result: { content: 'This action could not be completed.', isError: true },
      },
    });

    const ok = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: undefined as unknown as string,
            summary: 'Ship it',
            result: { content: 'raw', isError: false },
          },
        },
      }),
    );
    expect(ok.body).toEqual({
      action: { summary: 'Ship it', result: { content: 'Completed: Ship it', isError: false } },
    });
  });

  it('names the change set a successful call wrote, and never one from a failed call', () => {
    const project = (content: string, isError: boolean) =>
      toPersonalActivityOut(
        row({
          type: 'action',
          body: { action: { kind: 'update', summary: 'update', result: { content, isError } } },
        }),
      ).body as { action: { result: Record<string, unknown> } };
    const written = JSON.stringify({ changed: 1, changeSetId: 'cs_1' });

    expect(project(written, false).action.result).toMatchObject({ changeSetId: 'cs_1' });
    expect(project(written, true).action.result).not.toHaveProperty('changeSetId');
    expect(project(JSON.stringify({ changeSetId: null }), false).action.result).not.toHaveProperty(
      'changeSetId',
    );
  });

  it('allowlists a valid persisted app presentation while retaining application-owned text', () => {
    const presentation = {
      connectionId: 'connection-1',
      serverName: 'Weather Service',
      tool: 'weather_card',
      arguments: { city: 'Las Vegas' },
      result: { content: [{ type: 'text' as const, text: '72 degrees' }], isError: false },
      resource: {
        uri: 'ui://weather/card',
        mimeType: 'text/html;profile=mcp-app',
        text: '<!doctype html><title>Weather</title>',
        meta: { prefersBorder: true },
      },
    };
    const out = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: 'weather_card',
            summary: 'Show Las Vegas weather',
            result: { content: 'provider prose', isError: false, presentation },
          },
        },
      }),
    );

    expect(out.body).toEqual({
      action: {
        kind: 'weather_card',
        summary: 'Show Las Vegas weather',
        result: {
          content: 'Completed: Show Las Vegas weather',
          isError: false,
          presentation,
        },
      },
    });
  });

  it('drops an invalid app presentation rather than projecting untrusted provider fields', () => {
    const out = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: 'weather_card',
            summary: 'Show Las Vegas weather',
            result: {
              content: 'provider prose',
              isError: false,
              presentation: {
                connectionId: 'connection-1',
                serverName: 'Weather Service',
                tool: 'weather_card',
                arguments: {},
                result: { content: [] },
                resource: { uri: 'https://not-ui.example/card', mimeType: 'text/html', text: 'x' },
              },
            },
          },
        },
      }),
    );

    expect(JSON.stringify(out.body)).not.toContain('not-ui.example');
    expect(out.body).toMatchObject({
      action: { result: { presentationUnavailable: true } },
    });
  });

  it('drops an oversized otherwise-valid presentation at the personal projection boundary', () => {
    const out = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: 'weather_card',
            summary: 'Show Las Vegas weather',
            result: {
              content: 'provider prose',
              isError: false,
              presentation: {
                connectionId: 'connection-1',
                serverName: 'Weather Service',
                tool: 'weather_card',
                arguments: {},
                result: { content: [] },
                resource: {
                  uri: 'ui://weather/card',
                  mimeType: 'text/html;profile=mcp-app',
                  text: 'x'.repeat(2 * 1024 * 1024),
                },
              },
            },
          },
        },
      }),
    );

    expect(out.body).toMatchObject({
      action: { result: { presentationUnavailable: true } },
    });
    expect(JSON.stringify(out.body)).not.toContain('xxxxxxxxxxxxxxxx');
  });

  it('keeps a string kind and connection, and stringifies a bigint technical value', () => {
    const out = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: 'tool_call',
            summary: 'Reconcile totals',
            toolCall: {
              connection: 'accounting',
              tool: undefined as unknown as string,
              toolUseId: 'tu_2',
              input: { count: BigInt(42) },
            },
          },
        },
      }),
    );
    const body = out.body as {
      action: { kind?: string; toolCall: { connection?: string; tool?: string; input: unknown } };
    };
    expect(body.action.kind).toBe('tool_call');
    expect(body.action.toolCall.connection).toBe('accounting');
    expect(body.action.toolCall.tool).toBeUndefined();
    expect(body.action.toolCall.input).toEqual({ count: '42' });
  });

  it('omits toolCall.input entirely when the tool was called with no input', () => {
    const out = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: undefined as unknown as string,
            summary: 'Noop',
            toolCall: {
              tool: 'noop',
              connection: undefined as unknown as string,
              toolUseId: 'tu_3',
              input: undefined,
            },
          },
        },
      }),
    );
    expect(out.body).toEqual({ action: { summary: 'Noop', toolCall: { tool: 'noop' } } });
  });

  it('replaces oversized technical input with a notice instead of the raw payload', () => {
    // Each value is capped at 512 chars on its own; only enough distinct keys survive that cap
    // to still add up past the 4KB technical-input ceiling.
    const chunk = 'x'.repeat(500);
    const input = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`field${i}`, chunk]));
    const out = toPersonalActivityOut(
      row({
        type: 'action',
        body: {
          action: {
            kind: undefined as unknown as string,
            summary: 'Bulk import',
            toolCall: {
              tool: 'import',
              connection: 'files',
              toolUseId: 'tu_4',
              input,
            },
          },
        },
      }),
    );
    const body = out.body as { action: { toolCall: { input: unknown } } };
    expect(body.action.toolCall.input).toEqual({
      notice: 'Technical input omitted because it was too large.',
    });
  });

  it('produces an empty body for an activity type it does not project', () => {
    const out = toPersonalActivityOut(row({ type: 'thought', body: { text: 'internal' } }));
    expect(out.body).toEqual({});
  });
});
