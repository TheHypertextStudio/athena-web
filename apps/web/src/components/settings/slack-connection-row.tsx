/**
 * `settings` — Slack's place in the Connections directory.
 *
 * @remarks
 * Slack mirrors Google Calendar and Notion: instead of sprawling its bot controls, channel
 * bindings, and personal presence toggles across the top-level Connections page, it renders as a
 * single row leading to its dedicated nested Slack page.
 */
import type { JSX } from 'react';

import { SettingRow } from './setting-row';
import { SETTINGS_NODES } from './settings-capabilities';
import { SettingsGroup } from './settings-group';

/** Props for {@link SlackConnectionRow}. */
export interface SlackConnectionRowProps {
  /** Route to the nested Slack configuration page. */
  readonly href: string;
}

/**
 * The Slack connection, as one row that opens its own nested page.
 *
 * @param props - The {@link SlackConnectionRowProps}.
 * @returns the rendered group.
 */
export function SlackConnectionRow({ href }: SlackConnectionRowProps): JSX.Element {
  return (
    <SettingsGroup capability={SETTINGS_NODES.connectionsSlackEntry} body="rows">
      <SettingRow
        label="Slack"
        description="Save Slack messages as tasks, preview Docket links, and show Focus in your status."
        href={href}
      />
    </SettingsGroup>
  );
}
