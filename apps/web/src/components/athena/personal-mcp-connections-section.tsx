'use client';

/**
 * User-owned remote MCP server connections for personal Athena (`/v1/me/athena/connections`).
 */
import type { PersonalMcpConnectionOut } from '@docket/athena/athena-contract';
import { Cable } from '@docket/ui/icons';
import { ConfirmDestructiveDialog, EmptyState, InlineBanner } from '@docket/ui/components';
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  Input,
  Select,
  Skeleton,
  Surface,
} from '@docket/ui/primitives';
import { type JSX, useEffect, useState } from 'react';

import { EditableTitle } from '@/components/editor/editable-title';
import {
  connectorReadinessLabel,
  deriveMcpConnectorDraft,
} from '@/components/settings/mcp-connector-draft';
import { SETTINGS_NODES } from '@/components/settings/settings-capabilities';
import { SettingsGroup } from '@/components/settings/settings-group';
import { api } from '@/lib/api';
import { UserFacingError } from '@/lib/problem';
import {
  apiQueryOptions,
  queryKeys,
  STALE,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';

const ALIAS_PATTERN = /^[a-z][a-z0-9_]{1,20}$/;

interface AddPersonalConnectionDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

interface ConnectionEditPatch {
  readonly name?: string;
  readonly alias?: string;
}

interface PersonalMcpConnectionRowProps {
  readonly conn: PersonalMcpConnectionOut;
}

interface ConnectionHeaderProps {
  readonly conn: PersonalMcpConnectionOut;
  readonly onSaveName: (name: string) => void;
}

interface ConnectionRowControlsProps {
  readonly conn: PersonalMcpConnectionOut;
  readonly aliasDraft: string;
  readonly aliasError: string | null;
  readonly busy: boolean;
  readonly onAliasChange: (value: string) => void;
  readonly onAliasCommit: () => void;
  readonly onPrimaryAction: () => void;
  readonly onDisconnect: () => void;
}

interface AddPersonalMcpConnectionFormProps {
  readonly onConnected: () => void;
}

interface PersonalMcpAuthFieldsProps {
  readonly authMode: 'oauth' | 'bearer' | 'none';
  readonly bearerToken: string;
  readonly onAuthModeChange: (mode: 'oauth' | 'bearer' | 'none') => void;
  readonly onBearerTokenChange: (token: string) => void;
}

/** Personal remote MCP connections section for Settings -> Athena. */
export function PersonalMcpConnectionsSection(): JSX.Element {
  const [addOpen, setAddOpen] = useState(false);
  const listQ = useApiQuery(
    apiQueryOptions(
      queryKeys.athenaConnections(),
      () => api.v1.me.athena.connections.$get({ query: { limit: '100' } }),
      'Could not load personal MCP connections.',
      { staleTime: STALE.volatile },
    ),
  );
  const items = listQ.data?.items ?? [];

  return (
    <SettingsGroup
      capability={SETTINGS_NODES.athenaPersonalConnections}
      action={
        items.length > 0 ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setAddOpen(true);
            }}
          >
            Add personal tool
          </Button>
        ) : undefined
      }
    >
      {listQ.isPending ? (
        // placeholder: personal remote MCP connections loaded asynchronously for this account
        <div className="flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-14 w-full rounded-xl" />
        </div>
      ) : items.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {items.map((conn) => (
            <PersonalMcpConnectionRow key={conn.id} conn={conn} />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={Cable}
          title="No personal tools connected"
          body="Connect an MCP server only your personal Athena can call without sharing it with a workspace."
          frame="none"
          cta={{
            label: 'Add personal tool',
            onClick: () => {
              setAddOpen(true);
            },
          }}
        />
      )}

      <AddPersonalConnectionDialog open={addOpen} onOpenChange={setAddOpen} />
    </SettingsGroup>
  );
}

function AddPersonalConnectionDialog({
  open,
  onOpenChange,
}: AddPersonalConnectionDialogProps): JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect a personal MCP server</DialogTitle>
          <DialogDescription>
            Credentials are encrypted and used only by your own Athena sessions.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <AddPersonalMcpConnectionForm
            onConnected={() => {
              onOpenChange(false);
            }}
          />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function usePersonalConnectionMutations(conn: PersonalMcpConnectionOut) {
  const invalidateKeys = [queryKeys.athenaConnections()];
  const edit = useApiMutation({
    mutationFn: (vars: ConnectionEditPatch) =>
      unwrap(
        () => api.v1.me.athena.connections[':id'].$patch({ param: { id: conn.id }, json: vars }),
        'Could not update personal MCP connection.',
      ),
    invalidateKeys,
  });
  const authorize = useApiMutation({
    mutationFn: () =>
      unwrap(
        () => api.v1.me.athena.connections[':id'].authorize.$post({ param: { id: conn.id } }),
        'Could not start OAuth approval.',
      ),
    onSuccess: (auth) => {
      window.location.assign(auth.authorizationUrl);
    },
  });
  const reconnect = useApiMutation({
    mutationFn: () =>
      unwrap(
        () => api.v1.me.athena.connections[':id'].reconnect.$post({ param: { id: conn.id } }),
        'Could not verify this personal MCP server.',
      ),
    invalidateKeys,
  });
  const remove = useApiMutation({
    mutationFn: () =>
      unwrap(
        () => api.v1.me.athena.connections[':id'].$delete({ param: { id: conn.id } }),
        'Could not remove this personal MCP server.',
      ),
    invalidateKeys,
  });
  return { edit, authorize, reconnect, remove };
}

function ConnectionHeader({ conn, onSaveName }: ConnectionHeaderProps): JSX.Element {
  const badgeVariant =
    conn.status === 'connected' ? 'default' : conn.status === 'error' ? 'destructive' : 'secondary';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="max-w-xs min-w-0 flex-1">
        <EditableTitle
          value={conn.name}
          onSave={onSaveName}
          canEdit
          ariaLabel="Personal connector name"
          className="text-on-surface text-label-large"
          placeholder="Connector name"
        />
      </span>
      <Badge variant={badgeVariant}>{connectorReadinessLabel(conn.status)}</Badge>
      {conn.toolCount !== null ? (
        <span className="text-on-surface-variant text-body-small">
          {String(conn.toolCount)} tool{conn.toolCount === 1 ? '' : 's'}
        </span>
      ) : null}
    </div>
  );
}

function PersonalMcpConnectionRow({ conn }: PersonalMcpConnectionRowProps): JSX.Element {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [aliasDraft, setAliasDraft] = useState(conn.alias);
  const [aliasError, setAliasError] = useState<string | null>(null);
  const { edit, authorize, reconnect, remove } = usePersonalConnectionMutations(conn);

  useEffect(() => {
    setAliasDraft(conn.alias);
  }, [conn.alias]);

  const busy = edit.isPending || authorize.isPending || reconnect.isPending || remove.isPending;

  function commitAlias(): void {
    const next = aliasDraft.trim();
    if (next === conn.alias) {
      setAliasError(null);
      return;
    }
    if (!ALIAS_PATTERN.test(next)) {
      setAliasError('Use 2-21 lowercase letters, numbers, or underscores, starting with a letter.');
      return;
    }
    setAliasError(null);
    edit.mutate({ alias: next });
  }

  return (
    <Surface as="li" tone="well" shape="small" pad="comfortable" className="flex flex-col gap-3">
      <ConnectionHeader
        conn={conn}
        onSaveName={(name) => {
          edit.mutate({ name });
        }}
      />
      {conn.status === 'error' ? (
        <InlineBanner tone="critical" density="compact" title="Connection check failed.">
          {conn.lastError ?? 'Reconnect or re-verify the server URL.'}
        </InlineBanner>
      ) : null}
      <ConnectionRowControls
        conn={conn}
        aliasDraft={aliasDraft}
        aliasError={aliasError}
        busy={busy}
        onAliasChange={setAliasDraft}
        onAliasCommit={commitAlias}
        onPrimaryAction={() => {
          if (conn.authMode === 'oauth' && conn.status !== 'connected') {
            authorize.mutate(undefined);
          } else {
            reconnect.mutate(undefined);
          }
        }}
        onDisconnect={() => {
          setConfirmRemove(true);
        }}
      />
      <ConfirmDestructiveDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Disconnect ${conn.name}?`}
        description="Your personal Athena sessions will immediately lose access to these tools."
        confirmLabel="Disconnect"
        pending={remove.isPending}
        onConfirm={() => {
          remove.mutate(undefined, {
            onSuccess: () => {
              setConfirmRemove(false);
            },
          });
        }}
      />
    </Surface>
  );
}

function ConnectionRowControls({
  conn,
  aliasDraft,
  aliasError,
  busy,
  onAliasChange,
  onAliasCommit,
  onPrimaryAction,
  onDisconnect,
}: ConnectionRowControlsProps): JSX.Element {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label="Tool prefix">
        <Input
          aria-label="Personal tool prefix"
          value={aliasDraft}
          maxLength={21}
          className="h-8 max-w-[10rem] font-mono"
          onChange={(event) => {
            onAliasChange(event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'));
          }}
          onBlur={onAliasCommit}
        />
      </Field>
      {aliasError ? <FieldError>{aliasError}</FieldError> : null}
      <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onPrimaryAction}>
        {conn.authMode === 'oauth' && conn.status !== 'connected' ? 'Approve OAuth' : 'Reconnect'}
      </Button>
      <Button
        type="button"
        variant="ghost-destructive"
        size="sm"
        disabled={busy}
        onClick={onDisconnect}
      >
        Disconnect
      </Button>
    </div>
  );
}

function usePersonalMcpConnectForm(onConnected: () => void) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [alias, setAlias] = useState('');
  const [authMode, setAuthMode] = useState<'oauth' | 'bearer' | 'none'>('oauth');
  const [bearerToken, setBearerToken] = useState('');

  const preview = useApiMutation({
    mutationFn: () =>
      unwrap(
        () => api.v1.me.athena.connections.preview.$post({ json: { url: url.trim() } }),
        'Could not inspect that MCP server.',
      ),
    onSuccess: (server) => {
      if (!name.trim()) setName(server.name);
    },
  });

  const connect = useApiMutation({
    mutationFn: async () => {
      const created = await unwrap(
        () =>
          api.v1.me.athena.connections.$post({
            json: {
              url: url.trim(),
              name: name.trim(),
              alias: alias.trim(),
              authMode,
              ...(authMode === 'bearer' && bearerToken.trim()
                ? { bearerToken: bearerToken.trim() }
                : {}),
            },
          }),
        'Could not save personal MCP connection.',
      );
      if (authMode === 'oauth') {
        const auth = await unwrap(
          () => api.v1.me.athena.connections[':id'].authorize.$post({ param: { id: created.id } }),
          'Could not start OAuth approval.',
        );
        return auth.authorizationUrl;
      }
      if (created.status !== 'connected') {
        throw new UserFacingError(created.lastError ?? 'Personal MCP health check failed.');
      }
      return null;
    },
    invalidateKeys: [queryKeys.athenaConnections()],
    onSuccess: (authorizationUrl) => {
      if (authorizationUrl) {
        window.location.assign(authorizationUrl);
        return;
      }
      onConnected();
    },
  });

  return {
    url,
    setUrl,
    name,
    setName,
    alias,
    setAlias,
    authMode,
    setAuthMode,
    bearerToken,
    setBearerToken,
    preview,
    connect,
  };
}

function PersonalMcpAuthFields({
  authMode,
  bearerToken,
  onAuthModeChange,
  onBearerTokenChange,
}: PersonalMcpAuthFieldsProps): JSX.Element {
  return (
    <>
      <Field label="Authentication">
        <Select
          value={authMode}
          onChange={(event) => {
            onAuthModeChange(event.target.value as 'oauth' | 'bearer' | 'none');
          }}
        >
          <option value="oauth">OAuth approval</option>
          <option value="bearer">Bearer token</option>
          <option value="none">None</option>
        </Select>
      </Field>
      {authMode === 'bearer' ? (
        <Field label="Bearer token">
          <Input
            type="password"
            required
            value={bearerToken}
            onChange={(event) => {
              onBearerTokenChange(event.target.value);
            }}
          />
        </Field>
      ) : null}
    </>
  );
}

function AddPersonalMcpConnectionForm({
  onConnected,
}: AddPersonalMcpConnectionFormProps): JSX.Element {
  const form = usePersonalMcpConnectForm(onConnected);
  const canSubmit =
    form.url.trim().length > 0 &&
    form.name.trim().length > 0 &&
    ALIAS_PATTERN.test(form.alias.trim()) &&
    (form.authMode !== 'bearer' || form.bearerToken.trim().length > 0) &&
    !form.connect.isPending;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) form.connect.mutate(undefined);
      }}
    >
      <Field label="Server URL">
        <Input
          type="url"
          required
          placeholder="https://mcp.example.com/mcp"
          value={form.url}
          onChange={(event) => {
            const nextUrl = event.target.value;
            const draft = deriveMcpConnectorDraft(nextUrl, { label: form.name, alias: form.alias });
            form.setUrl(nextUrl);
            if (!form.name.trim()) form.setName(draft.label);
            if (!form.alias.trim()) form.setAlias(draft.alias);
          }}
          onBlur={() => {
            if (form.url.trim()) form.preview.mutate(undefined);
          }}
        />
      </Field>
      <Field label="Visible name">
        <Input
          required
          placeholder="My MCP Server"
          value={form.name}
          onChange={(event) => {
            form.setName(event.target.value);
          }}
        />
      </Field>
      <Field label="Tool prefix">
        <Input
          required
          placeholder="sunsama"
          value={form.alias}
          onChange={(event) => {
            form.setAlias(event.target.value.toLowerCase());
          }}
        />
      </Field>
      <PersonalMcpAuthFields
        authMode={form.authMode}
        bearerToken={form.bearerToken}
        onAuthModeChange={form.setAuthMode}
        onBearerTokenChange={form.setBearerToken}
      />
      <Button type="submit" disabled={!canSubmit} className="self-start">
        {form.connect.isPending ? 'Connecting…' : 'Connect'}
      </Button>
    </form>
  );
}
