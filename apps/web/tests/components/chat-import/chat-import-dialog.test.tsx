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

function paste(text: string) {
  fireEvent.change(screen.getByLabelText('Chatbot answer'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Review as plan' }));
}

const block = (json: unknown) => `Summary.\n\n\`\`\`docket-import\n${JSON.stringify(json)}\n\`\`\``;

describe('ChatImportDialog', () => {
  beforeEach(() => {
    push.mockReset();
    post.mockReset();
  });
  afterEach(cleanup);

  it('copies the exact versioned prompt text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderDialog();

    fireEvent.click(screen.getAllByRole('button', { name: 'Copy prompt' })[0] as HTMLElement);

    expect(writeText).toHaveBeenCalledWith(CHAT_IMPORT_PROMPTS[0]?.text);
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
  });

  it('names the failing item and sends nothing for a malformed block', () => {
    renderDialog();

    paste(block({ format: 'docket-import/1', items: [{ id: 't1', kind: 'task' }] }));

    expect(screen.getByRole('alert').textContent).toContain(
      'Item 1: the title is missing or not in the expected form.',
    );
    expect(post).not.toHaveBeenCalled();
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

    paste(block({ format: 'docket-import/1', items: [{ id: 't1', kind: 'task', title: 'Ship' }] }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/orgs/org_1/plans/plan_1'));
    expect(post).toHaveBeenCalledWith({
      param: { orgId: 'org_1' },
      json: { text: expect.stringContaining('docket-import') as string },
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
