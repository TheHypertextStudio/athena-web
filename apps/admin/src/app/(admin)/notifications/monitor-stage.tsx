'use client';

import {
  Badge,
  Button,
  Row,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Stack,
  Surface,
  Text,
} from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import type { AdminNotificationRecipient } from '@/lib/types';

/** Minimal delivery row shown in the monitor stage. */
export interface NotificationMonitorDelivery {
  /** Delivery id. */
  readonly id: string;
  /** Delivery channel. */
  readonly channel: string;
  /** Delivery status. */
  readonly status: string;
}

/** Minimal inbound event row shown in the monitor stage. */
export interface NotificationMonitorInboundEvent {
  /** Inbound event id. */
  readonly id: string;
  /** Event channel. */
  readonly channel: string;
  /** Event kind. */
  readonly kind: string;
}

/** Minimal operator audit row shown in the monitor stage. */
export interface NotificationMonitorAuditEvent {
  /** Audit event id. */
  readonly id: string;
  /** Audit event type. */
  readonly type: string;
}

/** Props for {@link MonitorStage}. */
export interface MonitorStageProps {
  /** What was delivered, and on which channel. */
  readonly deliveries: readonly NotificationMonitorDelivery[];
  /** What came back — replies, bounces, and other inbound events. */
  readonly inboundEvents: readonly NotificationMonitorInboundEvent[];
  /** What operators did to this announcement. */
  readonly auditEvents: readonly NotificationMonitorAuditEvent[];
  /** Snapshotted recipient eligibility rows for the selected announcement. */
  readonly recipients?: readonly AdminNotificationRecipient[] | undefined;
}

/**
 * The last stage: what actually happened after sending, plus recipient snapshot inspection.
 */
export function MonitorStage({
  deliveries,
  inboundEvents,
  auditEvents,
  recipients = [],
}: MonitorStageProps): JSX.Element {
  const [recipientsOpen, setRecipientsOpen] = useState(false);

  return (
    <Stack gap={4}>
      <Row align="center" justify="between" className="flex-wrap" gap={2}>
        <Text as="p" token="body-medium" tone="muted">
          Snapshot covers {recipients.length} recipient{recipients.length === 1 ? '' : 's'}.
        </Text>
        <Button
          variant="secondary"
          controlSize="sm"
          onClick={() => {
            setRecipientsOpen(true);
          }}
        >
          Inspect recipients ({recipients.length})
        </Button>
      </Row>

      <div className="grid gap-6 @2xl:grid-cols-3">
        <EventColumn
          title="Deliveries"
          empty="Nothing delivered yet."
          items={deliveries.map((delivery) => ({
            id: delivery.id,
            text: `${delivery.channel} · ${delivery.status}`,
          }))}
        />
        <EventColumn
          title="Inbound"
          empty="Nothing has come back."
          items={inboundEvents.map((event) => ({
            id: event.id,
            text: `${event.channel} · ${event.kind}`,
          }))}
        />
        <EventColumn
          title="Operator actions"
          empty="No operator action recorded."
          items={auditEvents.map((event) => ({
            id: event.id,
            text: event.type.replaceAll('_', ' '),
          }))}
        />
      </div>

      <RecipientsSheet
        open={recipientsOpen}
        onOpenChange={setRecipientsOpen}
        recipients={recipients}
      />
    </Stack>
  );
}

/** Drawer showing the immutable per-recipient snapshot rows (`GET /admin/notifications/:id/recipients`). */
function RecipientsSheet({
  open,
  onOpenChange,
  recipients,
}: {
  readonly open: boolean;
  readonly onOpenChange: (next: boolean) => void;
  readonly recipients: readonly AdminNotificationRecipient[];
}): JSX.Element {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" size="standard">
        <SheetHeader>
          <SheetTitle>Recipient snapshot</SheetTitle>
          <SheetDescription>
            Resolved targets and channel eligibility captured for this announcement.
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          {recipients.length === 0 ? (
            <Text as="p" token="body-medium" tone="muted">
              No recipients snapshotted yet.
            </Text>
          ) : (
            <Stack gap={2}>
              {recipients.map((recipient) => {
                const suppressed = recipient.suppressions.length > 0;
                const suppressionText = recipient.suppressions
                  .map((s) => s.reason.replaceAll('_', ' '))
                  .join(', ');
                return (
                  <Surface key={recipient.id} tone="well" shape="small" pad="comfortable">
                    <Stack gap={1}>
                      <Row align="center" justify="between" gap={2} className="flex-wrap">
                        <Text as="p" token="label-large">
                          {recipient.userId}
                        </Text>
                        <Badge variant={suppressed ? 'outline' : 'secondary'}>
                          {suppressed ? 'Suppressed' : 'Eligible'}
                        </Badge>
                      </Row>
                      <Text as="p" token="body-medium" tone="muted">
                        Reason: {recipient.reason.replaceAll('_', ' ')}
                        {recipient.organizationId ? ` · Org ${recipient.organizationId}` : ''}
                        {suppressionText ? ` · ${suppressionText}` : ''}
                      </Text>
                    </Stack>
                  </Surface>
                );
              })}
            </Stack>
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

/** One titled column of monitor rows. */
function EventColumn({
  title,
  empty,
  items,
}: {
  readonly title: string;
  readonly empty: string;
  readonly items: readonly { readonly id: string; readonly text: string }[];
}): JSX.Element {
  return (
    <Stack gap={2}>
      <Text as="h3" token="title-small">
        {title}
      </Text>
      {items.length === 0 ? (
        <Text as="p" token="body-medium" tone="muted">
          {empty}
        </Text>
      ) : (
        <Stack gap={1} as="ul">
          {items.map((item) => (
            <li key={item.id}>
              <Text as="span" token="body-medium" tone="muted">
                {item.text}
              </Text>
            </li>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
