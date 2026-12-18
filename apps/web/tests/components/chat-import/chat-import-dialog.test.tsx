/** Import from chat: copy a prompt, paste the answer, and land on the draft plan. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CHAT_IMPORT_PROMPTS } from '@docket/work/chat-import-prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
const post = vi.fn();
vi.mock('@/lib/interactions/navigation', () => ({ useAppRouter: () => ({ push }) }));
vi.mock('@/lib/api', () => ({
  api: { v1: { orgs: { ':orgId': { 'chat-import': { $post: post } } } } },
}));

const { ChatImportDialog } = await import('@/components/chat-import/chat-import-dialog');

function renderDialog() {
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChatImportDialog organizationId="org_1" onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  );
  return { onOpenChange };
}

async function copyPrompt(name = 'Whole conversation') {
  fireEvent.click(screen.getByRole('radio', { name }));
  fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));
  return screen.findByLabelText('Chatbot’s reply');
}

async function paste(text: string) {
  await copyPrompt();
  fireEvent.change(screen.getByLabelText('Chatbot’s reply'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Review as plan' }));
}

const block = (json: unknown) => `Summary.\n\n\`\`\`docket-import\n${JSON.stringify(json)}\n\`\`\``;

describe('ChatImportDialog', () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    push.mockReset();
    post.mockReset();
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
  });
  afterEach(cleanup);

  it('copies the chosen prompt, then asks for the answer', async () => {
    renderDialog();
    expect(screen.queryByLabelText('Chatbot’s reply')).toBeNull();

    await copyPrompt('One topic');

    expect(writeText).toHaveBeenCalledWith(CHAT_IMPORT_PROMPTS[1]?.text);
    expect(screen.getByText(/The prompt is on your clipboard\./)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt again' }));
    expect(writeText).toHaveBeenLastCalledWith(CHAT_IMPORT_PROMPTS[1]?.text);
  });

  it('lays out a reply pasted into the empty field', async () => {
    renderDialog();
    const answer = (await copyPrompt()) as HTMLTextAreaElement;

    fireEvent.paste(answer, {
      clipboardData: {
        getData: () => '  Done.\n\n```docket-import\n{"format":"docket-import/1","items":[]}\n```  ',
      },
    });

    expect(answer.value).toBe(
      'Done.\n\n```docket-import\n{\n  "format": "docket-import/1",\n  "items": []\n}\n```',
    );
  });

  it('stays on the first step when the copy fails', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByLabelText('Chatbot’s reply')).toBeNull();
  });

  it('shows the problems in place of the answer and sends nothing', async () => {
    renderDialog();

    await paste(block({ format: 'docket-import/1', items: [{ id: 't1', kind: 'task' }] }));

    const problems = screen.getByRole('list', { name: 'Problems in the reply' });
    expect(problems.textContent).toContain('Untitled task');
    expect(problems.textContent).toContain('Needs a title.');
    expect(screen.queryByLabelText('Chatbot’s reply')).toBeNull();
    expect(post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Edit reply' }));
    const answer = screen.getByLabelText('Chatbot’s reply');
    expect(answer).toBeInstanceOf(HTMLTextAreaElement);
    expect(answer instanceof HTMLTextAreaElement ? answer.value : '').toContain('t1');
  });

  it('copies a fix request that names each problem', async () => {
    renderDialog();
    await paste(block({ format: 'docket-import/1', items: [{ id: 't1', kind: 'task' }] }));
    writeText.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Copy fix request' }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Item "t1": needs a title.'));
    });
  });

  it('ends each problem with one period, before and after copying the fix request', async () => {
    renderDialog();
    await paste(
      block({
        format: 'docket-import/1',
        items: [{ id: 't1', kind: 'task', title: 'Write it', parent: 'p9' }],
      }),
    );
    const list = screen.getByRole('list', { name: 'Problems in the reply' });
    const before = list.textContent;
    expect(before).toContain('Write it');
    expect(before).toContain('Has a parent that isn’t a project in this reply.');
    expect(before).not.toContain('Item 1');
    expect(before).not.toContain('..');

    fireEvent.click(screen.getByRole('button', { name: 'Copy fix request' }));
    await screen.findByRole('button', { name: 'Copied' });

    expect(screen.getByRole('list', { name: 'Problems in the reply' }).textContent).toBe(before);
    expect(writeText).toHaveBeenLastCalledWith(expect.not.stringContaining('..'));
    expect(writeText).toHaveBeenLastCalledWith(
      expect.stringContaining('Item "t1" (Write it): "p9" is not a project in this import.'),
    );
  });

  it('keeps the step tracker on step 2 while the reply needs fixing', async () => {
    renderDialog();
    expect(screen.getByRole('listitem', { current: 'step' }).textContent).toContain(
      'Copy a prompt',
    );

    await paste(block({ format: 'docket-import/1', items: [{ id: 't1', kind: 'task' }] }));

    expect(screen.getByRole('listitem', { current: 'step' }).textContent).toContain(
      'Paste the reply',
    );
  });

  it('opens the draft plan after a valid paste', async () => {
    post.mockResolvedValue(
      new Response(
        JSON.stringify({
          planId: 'plan_1',
          href: '/orgs/org_1/plans/plan_1',
          source: 'block',
          items: 1,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const { onOpenChange } = renderDialog();

    await paste(
      block({ format: 'docket-import/1', items: [{ id: 't1', kind: 'task', title: 'Ship' }] }),
    );

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/orgs/org_1/plans/plan_1');
    });
    expect(post).toHaveBeenCalledWith({
      param: { orgId: 'org_1' },
      json: { text: expect.stringContaining('docket-import') as string },
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
