/** Import from a chatbot: copy the prompt, paste the reply, review it, and open the draft plan. */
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

const PROMPT = CHAT_IMPORT_PROMPTS[0]?.text ?? '';

function renderDialog() {
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChatImportDialog organizationId="org_1" onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  );
  return { onOpenChange };
}

async function copyPrompt() {
  fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));
  return screen.findByLabelText('Chatbot’s reply');
}

/** Paste into the empty reply field, the way a person does after copying the chatbot's reply. */
async function paste(text: string) {
  const field = await copyPrompt();
  fireEvent.paste(field, { clipboardData: { getData: () => text } });
}

function replyField(): HTMLTextAreaElement {
  const field = screen.getByLabelText('Chatbot’s reply');
  if (!(field instanceof HTMLTextAreaElement))
    throw new Error('The reply field is not a textarea.');
  return field;
}

function currentStep(): string {
  return screen.getByRole('listitem', { current: 'step' }).textContent ?? '';
}

function planResponse() {
  return new Response(
    JSON.stringify({
      planId: 'plan_1',
      href: '/orgs/org_1/plans/plan_1',
      source: 'block',
      items: 1,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

const block = (json: unknown) => `Summary.\n\n\`\`\`docket-import\n${JSON.stringify(json)}\n\`\`\``;
const untitled = block({ format: 'docket-import/1', items: [{ id: 't1', kind: 'task' }] });

describe('ChatImportDialog', () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    push.mockReset();
    post.mockReset();
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
  });
  afterEach(cleanup);

  it('copies the one export prompt, then asks for the reply', async () => {
    renderDialog();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByLabelText('Chatbot’s reply')).toBeNull();

    await copyPrompt();

    expect(writeText).toHaveBeenCalledWith(PROMPT);
    expect(currentStep()).toContain('Paste the reply');
    expect(screen.getByText(/use the copy button on its reply/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt again' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(2);
    });
    expect(writeText).toHaveBeenLastCalledWith(PROMPT);
  });

  it('limits the prompt to a topic when the person names one', async () => {
    renderDialog();

    fireEvent.change(screen.getByLabelText('Limit to a topic (optional)'), {
      target: { value: '  the beta launch ' },
    });
    await copyPrompt();

    expect(writeText).toHaveBeenCalledWith(
      `Only export what this conversation said about this topic, and leave out the rest: the beta launch\n\n${PROMPT}`,
    );
  });

  it('stays on the first step when the copy fails', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByLabelText('Chatbot’s reply')).toBeNull();
  });

  it('reviews a reply as soon as it is pasted, and keeps it laid out for editing', async () => {
    renderDialog();

    await paste('  Done.\n\n```docket-import\n{"format":"docket-import/1","items":[]}\n```  ');

    expect(currentStep()).toContain('Review');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(replyField().value).toBe(
      'Done.\n\n```docket-import\n{\n  "format": "docket-import/1",\n  "items": []\n}\n```',
    );
  });

  it('previews a valid export by title and opens it as a draft plan', async () => {
    post.mockResolvedValue(planResponse());
    const { onOpenChange } = renderDialog();

    await paste(
      block({
        format: 'docket-import/1',
        title: 'Beta launch',
        context: '# Decisions',
        items: [
          { id: 'p1', kind: 'project', title: 'Prepare the beta' },
          { id: 't1', kind: 'task', title: 'Write the invite email', parent: 'p1' },
          { id: 't2', kind: 'task', title: 'Book the venue', due: '2027-01-15' },
        ],
      }),
    );

    expect(screen.getByRole('heading', { name: 'Beta launch' })).toBeTruthy();
    expect(screen.getByText(/1 project and 2 tasks\./).textContent).toContain(
      'The chatbot’s notes become the plan’s description.',
    );
    const found = screen.getByRole('list', { name: 'What the chatbot found' }).textContent ?? '';
    expect(found).toContain('Prepare the beta');
    expect(found).toContain('Write the invite email');
    expect(found).toContain('Tasks from chat');
    expect(found).toContain('Book the venue');
    expect(found).toContain('Due Jan 15');
    expect(post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Open draft plan' }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/orgs/org_1/plans/plan_1');
    });
    expect(post).toHaveBeenCalledWith({
      param: { orgId: 'org_1' },
      json: { text: expect.stringContaining('docket-import') as string },
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('lists what a refused export needs, sends nothing, and goes back to the reply', async () => {
    renderDialog();

    await paste(untitled);

    const problems = screen.getByRole('list', { name: 'Problems in the reply' });
    expect(problems.textContent).toContain('Untitled task');
    expect(problems.textContent).toContain('Needs a title.');
    expect(screen.queryByLabelText('Chatbot’s reply')).toBeNull();
    expect(post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(replyField().value).toContain('t1');
  });

  it('copies a fix request, waits for the new reply, and can go back to the problems', async () => {
    renderDialog();
    await paste(untitled);
    writeText.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Copy fix request' }));

    expect(await screen.findByText(/Paste the fix request into the same chat\./)).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Item "t1": needs a title.'));
    expect(replyField().value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Copy fix request again' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(2);
    });
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining('needs a title.'));

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('list', { name: 'Problems in the reply' }).textContent).toContain(
      'Untitled task',
    );
  });

  it('names each refused item by its title and ends each problem with one period', async () => {
    renderDialog();
    await paste(
      block({
        format: 'docket-import/1',
        items: [{ id: 't1', kind: 'task', title: 'Write it', parent: 'p9' }],
      }),
    );
    const listed = screen.getByRole('list', { name: 'Problems in the reply' }).textContent ?? '';
    expect(listed).toContain('Write it');
    expect(listed).toContain('Has a parent that isn’t a project in this reply.');
    expect(listed).not.toContain('Item 1');
    expect(listed).not.toContain('..');

    fireEvent.click(screen.getByRole('button', { name: 'Copy fix request' }));
    await screen.findByLabelText('Chatbot’s reply');

    expect(writeText).toHaveBeenLastCalledWith(expect.not.stringContaining('..'));
    expect(writeText).toHaveBeenLastCalledWith(
      expect.stringContaining('Item "t1" (Write it): "p9" is not a project in this import.'),
    );
  });

  it('sends text with no export nowhere until the person asks Athena to read it', async () => {
    post.mockResolvedValue(planResponse());
    renderDialog();

    await paste('You: can we ship Friday?\nGemini: Yes, after the invite email goes out.');

    expect(screen.getByText(/This isn’t the chatbot’s export\./)).toBeTruthy();
    expect(screen.getByText(/Docket doesn’t keep the pasted text/)).toBeTruthy();
    expect(screen.queryByText(/first 4,000 characters/)).toBeNull();
    expect(post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Have Athena read it' }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/orgs/org_1/plans/plan_1');
    });
    expect(post).toHaveBeenCalledWith({
      param: { orgId: 'org_1' },
      json: { text: expect.stringContaining('can we ship Friday?') as string },
    });
  });

  it('says how much of a long paste Athena reads, and offers the prompt again', async () => {
    renderDialog();
    await paste('word '.repeat(1200));

    expect(screen.getByText(/Athena reads only the first 4,000 characters\./)).toBeTruthy();
    writeText.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt again' }));

    await screen.findByLabelText('Chatbot’s reply');
    expect(writeText).toHaveBeenCalledWith(PROMPT);
    expect(replyField().value).toBe('');
    expect(post).not.toHaveBeenCalled();
  });

  it('moves the step tracker through copy, paste and review', async () => {
    renderDialog();
    expect(currentStep()).toContain('Copy the prompt');

    await copyPrompt();
    expect(currentStep()).toContain('Paste the reply');

    fireEvent.change(replyField(), { target: { value: untitled } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(currentStep()).toContain('Review');
  });
});
