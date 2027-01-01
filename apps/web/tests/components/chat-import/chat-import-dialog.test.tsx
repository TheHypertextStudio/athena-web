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
      toCheck: 0,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

const block = (json: unknown) => `Summary.\n\n\`\`\`docket-import\n${JSON.stringify(json)}\n\`\`\``;
const untitled = block({ format: 'docket-import/1', items: [{ id: 't1', kind: 'task' }] });
/** An export the chatbot's reply cut off partway, so it is not JSON. */
const cutOff =
  'Summary.\n\n```docket-import\n{"format":"docket-import/1","items":[{"id":"t1",\n```';
const CANT_READ = 'Docket can’t read this export. Copy the fix request into the same chat.';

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
    expect(screen.getByText('Copy the chatbot’s reply and paste the reply here.')).toBeTruthy();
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

  it('shows an export Docket can’t read as soon as it is pasted, laid out for editing', async () => {
    renderDialog();

    await paste('  Done.\n\n```docket-import\n{"format":"docket-import/1","items":[]}\n```  ');

    expect(screen.getByText(CANT_READ)).toBeTruthy();
    expect(currentStep()).toContain('Review');
    expect(post).not.toHaveBeenCalled();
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

  it('opens an export with mistakes as a draft plan for Docket to repair', async () => {
    post.mockResolvedValue(planResponse());
    const { onOpenChange } = renderDialog();

    await paste(untitled);

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/orgs/org_1/plans/plan_1');
    });
    expect(post).toHaveBeenCalledWith({
      param: { orgId: 'org_1' },
      json: { text: expect.stringContaining('"kind": "task"') as string },
    });
    expect(screen.queryByRole('button', { name: 'Copy fix request' })).toBeNull();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('copies a fix request for a cut-off export, waits for the new reply, and can go back', async () => {
    renderDialog();
    await paste(cutOff);
    expect(screen.getByText(CANT_READ)).toBeTruthy();
    writeText.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Copy fix request' }));

    expect(
      await screen.findByText('Send the fix request in the same chat, then paste the reply here.'),
    ).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('- The docket-import block is not valid JSON.'),
    );
    expect(replyField().value).toBe('');
    expect(currentStep()).toContain('Reply');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText(CANT_READ)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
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

    fireEvent.change(replyField(), { target: { value: cutOff } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText(CANT_READ)).toBeTruthy();
    expect(currentStep()).toContain('Review');
  });
});
