'use client';

/**
 * Interactive MCP App widget launcher and inline viewer for the personal Athena workspace.
 */
import type { McpAppResource } from '@docket/integrations/mcp-apps';
import { InlineBanner } from '@docket/ui/components';
import { Button, Stack, Surface, Text } from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import {
  callMcpAppViewTool,
  type McpAppRender,
  type McpAppWidget,
  mcpAppWidgetsDef,
  renderMcpAppWidget,
} from '@/lib/athena/mcp-app-defs';
import { userErrorMessage } from '@/lib/problem';
import { useApiQuery } from '@/lib/query';

import { McpAppView } from './mcp-app-view';

function toMcpResource(rendered: McpAppRender): McpAppResource | null {
  if (!rendered.resource) return null;
  return {
    uri: rendered.resource.uri,
    mimeType: rendered.resource.mimeType,
    text: rendered.resource.text,
    ...(rendered.resource.prefersBorder !== undefined
      ? { _meta: { ui: { prefersBorder: rendered.resource.prefersBorder } } }
      : {}),
  };
}

function McpWidgetRow({
  widget,
  active,
  opening,
  onOpen,
}: {
  readonly widget: McpAppWidget;
  readonly active: boolean;
  readonly opening: boolean;
  readonly onOpen: () => void;
}): JSX.Element {
  return (
    <Surface tone="card" className="p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <Text token="label-medium" className="truncate">
            {widget.tool}
          </Text>
          <Text token="body-small" tone="muted" className="truncate">
            {widget.connectionName}
          </Text>
        </div>
        <Button
          type="button"
          controlSize="sm"
          variant={active ? 'secondary' : 'ghost'}
          disabled={opening}
          onClick={onOpen}
        >
          {opening ? 'Opening…' : active ? 'Reload' : 'Open'}
        </Button>
      </div>
    </Surface>
  );
}

function ActiveWidgetFrame({
  selected,
  rendered,
}: {
  readonly selected: McpAppWidget | null;
  readonly rendered: McpAppRender | null;
}): JSX.Element | null {
  const resource = rendered ? toMcpResource(rendered) : null;
  if (!selected || !rendered || !resource) return null;
  return (
    <McpAppView
      instanceId={`${selected.connectionId}:${selected.tool}`}
      resource={resource}
      tool={{ name: selected.tool, arguments: rendered.arguments }}
      result={rendered.result}
      serverName={selected.connectionName}
      onCallTool={(name, args) =>
        callMcpAppViewTool({ connectionId: selected.connectionId, tool: name, arguments: args })
      }
    />
  );
}

/** Displays connected MCP App widgets in Athena and opens selected widgets inline via {@link McpAppView}. */
export function McpAppWidgetsPanel(): JSX.Element | null {
  const widgetsQ = useApiQuery(mcpAppWidgetsDef);
  const widgets: readonly McpAppWidget[] = widgetsQ.data ?? [];

  const [selected, setSelected] = useState<McpAppWidget | null>(null);
  const [rendered, setRendered] = useState<McpAppRender | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (widgetsQ.isPending || widgetsQ.isError || widgets.length === 0) return null;

  const openWidget = async (widget: McpAppWidget): Promise<void> => {
    const key = `${widget.connectionId}:${widget.tool}`;
    setLoadingKey(key);
    setError(null);
    try {
      const next = await renderMcpAppWidget({
        connectionId: widget.connectionId,
        tool: widget.tool,
      });
      setSelected(widget);
      setRendered(next);
    } catch (cause) {
      setError(userErrorMessage(cause, 'Could not open that app widget.'));
    } finally {
      setLoadingKey(null);
    }
  };

  return (
    <Stack gap={3} data-slot="athena-mcp-widgets">
      <div className="flex items-center justify-between gap-2">
        <Text as="h2" token="label-medium" tone="muted">
          App widgets
        </Text>
        {selected ? (
          <Button
            type="button"
            variant="ghost"
            controlSize="sm"
            onClick={() => {
              setSelected(null);
              setRendered(null);
            }}
          >
            Close widget
          </Button>
        ) : null}
      </div>
      {error ? (
        <InlineBanner tone="critical" title="Widget error">
          {error}
        </InlineBanner>
      ) : null}
      <div className="flex flex-col gap-2">
        {widgets.map((widget) => {
          const key = `${widget.connectionId}:${widget.tool}`;
          return (
            <McpWidgetRow
              key={key}
              widget={widget}
              active={
                selected !== null &&
                selected.connectionId === widget.connectionId &&
                selected.tool === widget.tool
              }
              opening={loadingKey === key}
              onOpen={() => {
                void openWidget(widget);
              }}
            />
          );
        })}
      </div>
      <ActiveWidgetFrame selected={selected} rendered={rendered} />
    </Stack>
  );
}
