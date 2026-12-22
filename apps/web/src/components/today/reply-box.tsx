'use client';

/** `today/reply-box` — a reply written inside a Today row, under what it answers. */
import { Button, Row, Textarea } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useRef, useState } from 'react';

import { useAutosizeTextarea } from '@/components/editor/use-autosize-textarea';

const REPLY_LIMIT = 10_000;

/** Props for {@link ReplyBox}. */
export interface ReplyBoxProps {
  readonly placeholder: string;
  /** The field's full name for a screen reader, which hears it apart from its row. */
  readonly label: string;
  readonly sendLabel?: string;
  readonly busy: boolean;
  readonly onSend: (text: string) => void;
  /** The row's other action. It takes the primary button, so sending becomes the secondary one. */
  readonly primaryAction?: ReactNode;
}

/** Write back in place. A reply that fails to send stays in the box. */
export function ReplyBox({
  placeholder,
  label,
  sendLabel = 'Send',
  busy,
  onSend,
  primaryAction,
}: ReplyBoxProps): JSX.Element {
  const [reply, setReply] = useState('');
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useAutosizeTextarea(fieldRef, reply);
  const trimmed = reply.trim();
  const send = (): void => {
    if (trimmed && !busy) onSend(trimmed);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Row gap={2} align="end" justify="end" className={primaryAction ? 'flex-wrap' : undefined}>
        <Textarea
          ref={fieldRef}
          rows={1}
          value={reply}
          maxLength={REPLY_LIMIT}
          placeholder={placeholder}
          aria-label={label}
          className={
            primaryAction
              ? 'text-on-surface min-h-0 flex-1 basis-60 resize-none'
              : 'text-on-surface min-h-0 flex-1 resize-none'
          }
          onChange={(event) => {
            setReply(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              send();
            }
          }}
        />
        <Button
          type="submit"
          variant={primaryAction ? 'secondary' : 'default'}
          disabled={!trimmed || busy}
        >
          {sendLabel}
        </Button>
        {primaryAction}
      </Row>
    </form>
  );
}
