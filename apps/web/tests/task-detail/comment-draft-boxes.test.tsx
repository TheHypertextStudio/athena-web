/** An unsent comment and its files stay with the task and workspace they were started in. */
import '@testing-library/jest-dom/vitest';

import type { DeliverableOut } from '@docket/work/attachment-contract';
import { AttachmentId, TaskId } from '@docket/work/ids';
import { TooltipProvider } from '@docket/ui/primitives';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as QueryModule from '../../src/lib/query';
import { installProseMirrorLayoutShims } from '../editor/prosemirror-jsdom';

interface QueryInput {
  readonly queryKey: readonly string[];
}

interface MutationInput {
  readonly mutationFn: (input: unknown) => Promise<unknown>;
}

interface UploadControl {
  readonly orgId: string;
}

interface TransferInput {
  readonly file: File;
  readonly control: UploadControl;
}

interface FeedProps {
  readonly orgId: string;
  readonly taskId: TaskId;
}

/** What the server holds: every unsent file of one person, per workspace, with no box. */
const serverDrafts = vi.hoisted(() => new Map<string, DeliverableOut[]>());

vi.mock('../../src/lib/query', async (importOriginal) => {
  const actual = await importOriginal<typeof QueryModule>();
  return {
    ...actual,
    apiQueryOptions: (queryKey: readonly string[]) => ({ queryKey }),
    useApiQuery: ({ queryKey }: QueryInput) => ({
      data: { items: serverDrafts.get(queryKey[1] ?? '') ?? [] },
    }),
    useInfiniteApiQuery: () => ({ data: { pages: [{ items: [] }] }, isPending: false }),
    useApiMutation: (options: MutationInput) => ({
      mutateAsync: options.mutationFn,
    }),
  };
});
vi.mock('../../src/components/task-detail/task-delegated-work', () => ({
  TaskDelegatedWork: () => null,
}));
vi.mock('../../src/lib/upload-control', () => ({
  uploadControl: (orgId: string) => ({ orgId }),
}));
vi.mock('../../src/lib/resumable-upload', () => ({
  transferFile: ({ file, control }: TransferInput) => {
    const stored = serverDrafts.get(control.orgId) ?? [];
    const uploaded = {
      id: AttachmentId.parse(`01ARZ3NDEKTSV4RRFFQ69G5F${String(stored.length).padStart(2, '0')}`),
      title: file.name,
      fileName: file.name,
      mimeType: 'text/plain',
      byteSize: 4,
      downloadUrl: `/v1/orgs/${control.orgId}/deliverables/file/download`,
    };
    serverDrafts.set(control.orgId, [...stored, uploaded]);
    return Promise.resolve(uploaded);
  },
}));

const { TaskActivityFeed } = await import('../../src/components/task-detail/task-activity-feed');

installProseMirrorLayoutShims();

const FIRST_ORG = '01ARZ3NDEKTSV4RRFFQ69G5FB1';
const SECOND_ORG = '01ARZ3NDEKTSV4RRFFQ69G5FB2';
const FIRST_TASK = TaskId.parse('01ARZ3NDEKTSV4RRFFQ69G5FC1');
const SECOND_TASK = TaskId.parse('01ARZ3NDEKTSV4RRFFQ69G5FC2');

const client = new QueryClient();

function Feed({ orgId, taskId }: FeedProps): JSX.Element {
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TaskActivityFeed orgId={orgId} taskId={taskId} canComment onComment={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

const field = (): HTMLElement => screen.getByLabelText('Add a comment');

async function attach(name: string): Promise<void> {
  await userEvent.upload(
    screen.getByLabelText('Choose files to attach'),
    new File(['note'], name, { type: 'text/plain' }),
  );
  await screen.findByText(name);
}

afterEach(() => {
  cleanup();
  serverDrafts.clear();
  localStorage.clear();
});

describe('unsent comments', () => {
  it('keeps typed text and files with their own task', async () => {
    const view = render(<Feed orgId={FIRST_ORG} taskId={FIRST_TASK} />);
    await userEvent.type(field(), 'Only for the first task.');
    await attach('first.txt');

    view.rerender(<Feed orgId={FIRST_ORG} taskId={SECOND_TASK} />);
    expect(field()).toHaveTextContent('');
    expect(screen.queryByText('first.txt')).not.toBeInTheDocument();
    await attach('second.txt');

    view.rerender(<Feed orgId={FIRST_ORG} taskId={FIRST_TASK} />);
    await waitFor(() => expect(screen.getByText('first.txt')).toBeVisible());
    expect(screen.queryByText('second.txt')).not.toBeInTheDocument();
  });

  it('keeps typed text and files inside their own workspace', async () => {
    const view = render(<Feed orgId={FIRST_ORG} taskId={FIRST_TASK} />);
    await userEvent.type(field(), 'Only for the first workspace.');
    await attach('private.txt');

    // The same task id in another workspace, so only the workspace tells the two boxes apart.
    view.rerender(<Feed orgId={SECOND_ORG} taskId={FIRST_TASK} />);
    expect(field()).toHaveTextContent('');
    expect(screen.queryByText('private.txt')).not.toBeInTheDocument();

    view.rerender(<Feed orgId={FIRST_ORG} taskId={FIRST_TASK} />);
    await waitFor(() => expect(screen.getByText('private.txt')).toBeVisible());
  });

  it('does not offer a file it has no record of, such as one from before this rule', () => {
    serverDrafts.set(FIRST_ORG, [
      {
        id: AttachmentId.parse('01ARZ3NDEKTSV4RRFFQ69G5FD1'),
        title: 'stray.txt',
        fileName: 'stray.txt',
        mimeType: 'text/plain',
        byteSize: 4,
        downloadUrl: '/v1/stray',
      },
    ]);
    render(<Feed orgId={FIRST_ORG} taskId={FIRST_TASK} />);
    expect(screen.queryByText('stray.txt')).not.toBeInTheDocument();
  });
});
