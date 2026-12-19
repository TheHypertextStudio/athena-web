/** Import from a chatbot: copy the prompt, paste the reply, and land on the draft plan. */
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

function exportPreview(): string {
  return screen.getByRole('group', { name: 'The chatbot’s export' }).textContent;
}

function currentStep(): string {
  return screen.getByRole('listitem', { current: 'step' }).textContent;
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
    expect(screen.queryByRole('textbox')).toBeNull();

    await copyPrompt();

    expect(writeText).toHaveBeenCalledWith(PROMPT);
    expect(currentStep()).toContain('Reply');
    expect(document.activeElement).toBe(replyField());
    expect(screen.getByText('Copy the chatbot’s reply and paste it here.')).toBeTruthy();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(
      expect.arrayContaining(['Back', 'Continue']),
    );
    expect(screen.queryByRole('button', { name: 'Copy prompt again' })).toBeNull();
  });

  it('stays on the first step when the copy fails', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByLabelText('Chatbot’s reply')).toBeNull();
  });

  it('shows a reply that needs work as soon as it is pasted, laid out for editing', async () => {
    renderDialog();

    await paste('  Done.\n\n```docket-import\n{"format":"docket-import/1","items":[]}\n```  ');

    expect(
      screen.getByText('Some items have mistakes. Copy the fix request into the same chat.'),
    ).toBeTruthy();
    expect(exportPreview()).toContain('Needs a list of items.');
    expect(currentStep()).toContain('Review');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(replyField().value).toBe(
      'Done.\n\n```docket-import\n{\n  "format": "docket-import/1",\n  "items": []\n}\n```',
    );
  });

  it('opens a valid export as a draft plan as soon as it is pasted', async () => {
    post.mockResolvedValue(planResponse());
    const { onOpenChange } = renderDialog();

    await paste(
      block({
        format: 'docket-import/1',
        title: 'Beta launch',
        items: [
          { id: 'p1', kind: 'project', title: 'Prepare the beta' },
          { id: 't1', kind: 'task', title: 'Write the invite email', parent: 'p1' },
        ],
      }),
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

  it('opens a valid export typed or edited into the field with Continue', async () => {
    post.mockResolvedValue(planResponse());
    renderDialog();
    await copyPrompt();

    fireEvent.change(replyField(), {
      target: {
        value: block({
          format: 'docket-import/1',
          items: [{ id: 't1', kind: 'task', title: 'Ship' }],
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/orgs/org_1/plans/plan_1');
    });
  });

  it('shows a refused export as the plan it would become, sends nothing, and goes back', async () => {
    renderDialog();

    await paste(untitled);

    const preview = exportPreview();
    expect(preview).toContain('Imported from chat');
    expect(preview).toContain('Tasks from chat');
    expect(preview).toContain('Untitled task');
    expect(preview).toContain('Needs a title.');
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

    expect(
      await screen.findByText('Send the fix request in the same chat, then paste its reply here.'),
    ).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Item "t1": needs a title.'));
    expect(replyField().value).toBe('');
    expect(currentStep()).toContain('Reply');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(exportPreview()).toContain('Untitled task');
  });

  it('names each refused item by its title and ends each problem with one period', async () => {
    renderDialog();
    await paste(
      block({
        format: 'docket-import/1',
        items: [{ id: 't1', kind: 'task', title: 'Write it', parent: 'p9' }],
      }),
    );
    const listed = exportPreview();
    expect(listed).toContain('Write it');
    expect(listed).toContain('Has a parent that isn’t a project in this reply.');
    expect(listed).not.toContain('Item 1');
    expect(listed).not.toContain('..');

    fireEvent.click(screen.getByRole('button', { name: 'Copy fix request' }));
    await screen.findByLabelText('Chatbot’s reply');

    expect(writeText).toHaveBeenLastCalledWith(expect.not.stringContaining('..'));
    expect(writeText).toHaveBeenLastCalledWith(
      expect.stringContaining(
        'Item "t1" (Write it): its parent "p9" is not a project in this import.',
      ),
    );
  });

  it('puts each mistake on its item, in the plan the export would become', async () => {
    renderDialog();
    await paste(
      block({
        format: 'docket-import/1',
        title: 'Beta launch',
        items: [
          { id: 'p1', kind: 'project', title: 'Prepare the beta' },
          { id: 't1', kind: 'task', title: 'Send invites', parent: 'p1', due: 'Friday' },
          { id: 't2', kind: 'task', title: 'Write the FAQ', parent: 'p9' },
        ],
      }),
    );

    const preview = exportPreview();
    const order = [
      'Beta launch',
      'Prepare the beta',
      'Send invites',
      'Needs its due date written as YYYY-MM-DD.',
      'Tasks from chat',
      'Write the FAQ',
      'Has a parent that isn’t a project in this reply.',
    ].map((text) => preview.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((left, right) => left - right));
  });

  it('moves text with no export on to Review and sends it nowhere', async () => {
    renderDialog();
    const conversation = 'You: can we ship Friday?\nGemini: Yes, after the invite email goes out.';

    await paste(conversation);

    expect(
      screen.getByText(
        'That text has no export. Paste the chatbot’s whole reply, or copy the prompt again.',
      ),
    ).toBeTruthy();
    expect(currentStep()).toContain('Review');
    expect(screen.queryByLabelText('Chatbot’s reply')).toBeNull();
    expect(screen.queryByRole('button', { name: /Athena/ })).toBeNull();
    expect(post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(replyField().value).toBe(conversation);
  });

  it('copies the prompt again from Review and waits for a new reply', async () => {
    renderDialog();
    await paste('Only the summary, without the export.');
    writeText.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt again' }));

    await screen.findByLabelText('Chatbot’s reply');
    expect(writeText).toHaveBeenCalledWith(PROMPT);
    expect(replyField().value).toBe('');
    expect(currentStep()).toContain('Reply');
  });

  it('opens a corrected reply with Continue after going back to it', async () => {
    post.mockResolvedValue(planResponse());
    renderDialog();
    await paste('Only the summary, without the export.');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    fireEvent.change(replyField(), {
      target: {
        value: block({
          format: 'docket-import/1',
          items: [{ id: 't1', kind: 'task', title: 'Ship' }],
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/orgs/org_1/plans/plan_1');
    });
  });

  it('moves the tracker on to Review when a reply needs work', async () => {
    renderDialog();
    expect(currentStep()).toContain('Prompt');

    await copyPrompt();
    expect(currentStep()).toContain('Reply');

    fireEvent.change(replyField(), { target: { value: untitled } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(exportPreview()).toContain('Untitled task');
    expect(currentStep()).toContain('Review');
  });
});
