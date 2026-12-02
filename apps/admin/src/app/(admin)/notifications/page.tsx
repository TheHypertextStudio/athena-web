'use client';

import { useQueryClient } from '@tanstack/react-query';
import { type JSX, useState } from 'react';

import { NotificationAnnouncementConsole } from './notification-console';
import {
  notificationDraftToCreateInput,
  type NotificationAnnouncementDraft,
} from './notification-console-model';
import { api } from '@/lib/api';
import { STALE, apiQueryOptions, queryKeys, useApiMutation, useApiQuery } from '@/lib/query';
import type { AdminNotificationIntent } from '@/lib/types';

const emptyDraft: NotificationAnnouncementDraft = {
  subject: '',
  bodyText: '',
  audienceType: 'user',
  audienceValue: '',
  channels: ['web', 'email'],
  priority: 'normal',
  replyPolicy: 'none',
  scheduledAt: '',
};

const intentsListDef = apiQueryOptions(
  queryKeys.notifications(),
  () => api.admin.notifications.$get({ query: { limit: '25', offset: '0' } }),
  'Could not load notifications.',
  { staleTime: STALE.volatile },
);

function intentDetailDef(id: string, enabled: boolean) {
  return apiQueryOptions(
    queryKeys.notification(id),
    () => api.admin.notifications[':id'].$get({ param: { id } }),
    'Could not load intent.',
    { staleTime: STALE.volatile, enabled },
  );
}

function intentEstimateDef(id: string, enabled: boolean) {
  return apiQueryOptions(
    [...queryKeys.notification(id), 'estimate'] as const,
    () => api.admin.notifications[':id'].estimate.$get({ param: { id } }),
    'Could not estimate audience.',
    { staleTime: STALE.volatile, enabled },
  );
}

function intentPreviewDef(id: string, enabled: boolean) {
  return apiQueryOptions(
    [...queryKeys.notification(id), 'preview'] as const,
    () => api.admin.notifications[':id'].preview.$get({ param: { id } }),
    'Could not render preview.',
    { staleTime: STALE.volatile, enabled },
  );
}

function intentDeliveriesDef(id: string, enabled: boolean) {
  return apiQueryOptions(
    [...queryKeys.notification(id), 'deliveries'] as const,
    () => api.admin.notifications[':id'].deliveries.$get({ param: { id } }),
    'Could not load deliveries.',
    { staleTime: STALE.volatile, enabled },
  );
}

function intentInboundDef(id: string, enabled: boolean) {
  return apiQueryOptions(
    [...queryKeys.notification(id), 'inbound-events'] as const,
    () => api.admin.notifications[':id']['inbound-events'].$get({ param: { id } }),
    'Could not load inbound events.',
    { staleTime: STALE.volatile, enabled },
  );
}

function intentAuditDef(id: string, enabled: boolean) {
  return apiQueryOptions(
    [...queryKeys.notification(id), 'audit'] as const,
    () => api.admin.notifications[':id'].audit.$get({ param: { id } }),
    'Could not load notification audit.',
    { staleTime: STALE.volatile, enabled },
  );
}

function intentRecipientsDef(id: string, enabled: boolean) {
  return apiQueryOptions(
    queryKeys.notificationRecipients(id),
    () => api.admin.notifications[':id'].recipients.$get({ param: { id } }),
    'Could not load notification recipients.',
    { staleTime: STALE.volatile, enabled },
  );
}

/** Staff service-announcement console backed by TanStack Query. */
export default function NotificationsPage(): JSX.Element {
  const model = useNotificationsPageModel();
  return <NotificationAnnouncementConsole {...model} />;
}

function useNotificationsPageModel() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<NotificationAnnouncementDraft>(emptyDraft);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const listQuery = useApiQuery(intentsListDef);
  const intents: readonly AdminNotificationIntent[] = listQuery.data?.items ?? [];
  const activeId = selectedId ?? intents[0]?.id ?? '';
  const hasSelected = activeId.length > 0;

  const detail = useIntentQueries(activeId, hasSelected);
  const actions = useIntentMutations({
    onDraftCreated: (id) => {
      setDraft(emptyDraft);
      setSelectedId(id);
      setStatusMessage('Draft created');
    },
    onStatus: setStatusMessage,
  });

  const loading = listQuery.isPending || detail.isFetching;
  const pendingAction = actions.activeAction ?? (loading ? 'load' : null);
  const error = firstError([listQuery.error, detail.error, actions.error]);

  return {
    intents,
    selectedIntent: detail.intent,
    estimate: detail.estimate,
    preview: detail.preview,
    deliveries: detail.deliveries,
    inboundEvents: detail.inboundEvents,
    auditEvents: detail.auditEvents,
    recipients: detail.recipients,
    draft,
    pendingAction,
    error,
    statusMessage,
    onDraftChange: <K extends keyof NotificationAnnouncementDraft>(
      key: K,
      value: NotificationAnnouncementDraft[K],
    ) => {
      setDraft((current) => ({ ...current, [key]: value }));
    },
    onCreateDraft: () => {
      actions.createDraft.mutate(draft);
    },
    onRefreshReview: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
      setStatusMessage('Preview refreshed');
    },
    onTestSend: () => {
      if (activeId) actions.testSend.mutate(activeId);
    },
    onApprove: () => {
      if (activeId) actions.approve.mutate(activeId);
    },
    onSendNow: () => {
      if (activeId) actions.sendNow.mutate(activeId);
    },
    onCancel: () => {
      if (activeId) actions.cancel.mutate(activeId);
    },
    onSelectIntent: (id: string) => {
      setSelectedId(id);
      setStatusMessage(null);
    },
  };
}

function useIntentMonitorQueries(activeId: string, enabled: boolean) {
  const deliveriesQuery = useApiQuery(intentDeliveriesDef(activeId, enabled));
  const inboundQuery = useApiQuery(intentInboundDef(activeId, enabled));
  const auditQuery = useApiQuery(intentAuditDef(activeId, enabled));
  const recipientsQuery = useApiQuery(intentRecipientsDef(activeId, enabled));

  return {
    isFetching: enabled && deliveriesQuery.isFetching,
    deliveries: (deliveriesQuery.data?.items ?? []).map((d) => ({
      id: d.id,
      channel: d.channel,
      status: d.status,
    })),
    inboundEvents: (inboundQuery.data?.items ?? []).map((e) => ({
      id: e.id,
      channel: e.channel,
      kind: e.kind,
    })),
    auditEvents: (auditQuery.data?.items ?? []).map((e) => ({
      id: e.id,
      type: e.type,
    })),
    recipients: recipientsQuery.data?.items ?? [],
  };
}

function useIntentQueries(activeId: string, enabled: boolean) {
  const detailQuery = useApiQuery(intentDetailDef(activeId, enabled));
  const estimateQuery = useApiQuery(intentEstimateDef(activeId, enabled));
  const previewQuery = useApiQuery(intentPreviewDef(activeId, enabled));
  const monitor = useIntentMonitorQueries(activeId, enabled);

  const isFetching =
    monitor.isFetching ||
    (enabled && [detailQuery, estimateQuery, previewQuery].some((q) => q.isFetching));

  return {
    isFetching,
    error: firstError([detailQuery.error, estimateQuery.error, previewQuery.error]),
    intent: detailQuery.data ?? null,
    estimate: estimateQuery.data ?? null,
    preview: previewQuery.data ?? null,
    deliveries: monitor.deliveries,
    inboundEvents: monitor.inboundEvents,
    auditEvents: monitor.auditEvents,
    recipients: monitor.recipients,
  };
}

function useIntentMutations({
  onDraftCreated,
  onStatus,
}: {
  readonly onDraftCreated: (id: string) => void;
  readonly onStatus: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const refreshOpts = (message: string) => ({
    invalidates: [queryKeys.notifications()],
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
      onStatus(message);
    },
  });

  const createDraft = useApiMutation(
    (input: NotificationAnnouncementDraft) =>
      api.admin.notifications.$post({ json: notificationDraftToCreateInput(input) }),
    'Could not create notification draft.',
    {
      invalidates: [queryKeys.notifications()],
      onSuccess: async (created) => {
        await queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
        onDraftCreated(created.id);
      },
    },
  );
  const testSend = useApiMutation(
    (id: string) => api.admin.notifications[':id'].test.$post({ param: { id } }),
    'Could not send test notification.',
    refreshOpts('Test send queued'),
  );
  const approve = useApiMutation(
    (id: string) =>
      api.admin.notifications[':id'].decision.$put({
        param: { id },
        json: { decision: 'approved' },
      }),
    'Could not approve notification.',
    refreshOpts('Notification approved'),
  );
  const sendNow = useApiMutation(
    (id: string) => api.admin.notifications[':id'].send.$post({ param: { id } }),
    'Could not send notification.',
    refreshOpts('Notification sent'),
  );
  const cancel = useApiMutation(
    (id: string) => api.admin.notifications[':id'].cancel.$post({ param: { id } }),
    'Could not cancel notification.',
    refreshOpts('Notification canceled'),
  );

  const activeAction = resolveActiveMutation({
    create: createDraft.isPending,
    test: testSend.isPending,
    approve: approve.isPending,
    send: sendNow.isPending,
    cancel: cancel.isPending,
  });

  return {
    createDraft,
    testSend,
    approve,
    sendNow,
    cancel,
    activeAction,
    error: firstError([
      createDraft.error,
      testSend.error,
      approve.error,
      sendNow.error,
      cancel.error,
    ]),
  };
}

function resolveActiveMutation(flags: Readonly<Record<string, boolean>>): string | null {
  for (const [name, active] of Object.entries(flags)) {
    if (active) return name;
  }
  return null;
}

function firstError<T>(items: readonly (T | null | undefined)[]): T | null {
  for (const item of items) {
    if (item !== null && item !== undefined) return item;
  }
  return null;
}
