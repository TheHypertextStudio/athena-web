/** What a card shows when the assistant passed on the short answer without the graph. */
import type { CardHost, ToolResult } from './host';

/** Draw the short answer: how far the work is, what to do next, and a way to the graph in Docket. */
export function drawAnswer(host: CardHost, result: ToolResult): void {
  const answer = answerIn(result);
  if (answer === null) return;
  const { counts, about } = answer;
  const canvas = host.canvas();
  canvas.append(
    host.header({
      kind: about?.kind ?? 'org',
      title: about?.title ?? answer.workspace,
      lede: `${String(counts.completed)} of ${String(counts.completed + counts.remaining)} done`,
    }),
  );
  if (answer.next.length > 0) {
    const { node, body } = host.section({ label: 'Not blocked' });
    for (const { title, status, project, href } of answer.next) {
      body.append(host.row({ title, href, meta: project === null ? [status] : [status, project] }));
    }
    canvas.append(node);
  }
  const open = host.button(
    'Open graph in Docket',
    () => {
      host.link(answer.href);
    },
    { tonal: true },
  );
  canvas.append(open);
}

/** What an answer is about. */
interface AnswerSubject {
  readonly kind: string;
  readonly title: string;
}

/** How much work an answer covers. */
interface AnswerCounts {
  readonly remaining: number;
  readonly completed: number;
}

/** A task an answer names as ready next. */
interface AnswerTask {
  readonly title: string;
  readonly status: string;
  readonly project: string | null;
  readonly href: string;
}

/** The parts of the answer that are shown. Its full shape is in the API's `work-graph/contract.ts`. */
interface ShortAnswer {
  readonly workspace: string;
  readonly about: AnswerSubject | null;
  readonly counts: AnswerCounts;
  readonly next: readonly AnswerTask[];
  readonly href: string;
}

function answerIn({ structuredContent }: ToolResult): ShortAnswer | null {
  const answer = structuredContent;
  if (typeof answer !== 'object' || answer === null) return null;
  return 'next' in answer && 'counts' in answer ? (answer as ShortAnswer) : null;
}
