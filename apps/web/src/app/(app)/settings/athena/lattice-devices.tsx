'use client';

/** The person's paired computers, with the one Athena runs on marked. */
import { CheckCircle2, CircleDashed, CloudOff, XCircle } from '@docket/ui/icons';
import { Button, Chip, ControlGroup, DecorativeIcon } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { SettingRow } from '@/components/settings/setting-row';

import { LATTICE_DEVICE_STATUS_COPY } from './lattice-copy';

/** The device states the API reports. */
type DeviceStatus = 'unpaired' | 'reachable' | 'offline' | 'revoked';

/** One paired computer as the API returns it. */
interface LatticeDevice {
  readonly id: string;
  readonly name: string;
  readonly status: DeviceStatus;
  readonly selected: boolean;
}

/** Props for {@link LatticeDevices}. */
interface LatticeDevicesProps {
  readonly devices: readonly LatticeDevice[];
  /** Whether Athena runs on the chosen computer now. */
  readonly enabled: boolean;
  /** True while another computer is being chosen. */
  readonly choosing: boolean;
  /** True while Athena is being switched on or off the chosen computer. */
  readonly switching: boolean;
  readonly onChoose: (deviceId: string) => void;
  readonly onEnabledChange: (enabled: boolean) => void;
}

/** The leading glyph for one device state, plus the tone to frame it in when that state is worth calling out. */
function deviceIcon(status: DeviceStatus): typeof CheckCircle2 {
  switch (status) {
    case 'reachable':
      return CheckCircle2;
    case 'offline':
      return CloudOff;
    case 'unpaired':
      return CircleDashed;
    case 'revoked':
      return XCircle;
  }
}

/** Retint a device row's icon frame for the states worth a tonal call-out; ready/asleep stay neutral. */
const DEVICE_ICON_TONE: Readonly<Record<DeviceStatus, string>> = {
  reachable: '',
  offline: '',
  unpaired: '',
  revoked: 'bg-error/12 text-error',
};

/** List the paired computers and let the person choose one, or switch the chosen one on and off. */
export function LatticeDevices({
  devices,
  enabled,
  choosing,
  switching,
  onChoose,
  onEnabledChange,
}: LatticeDevicesProps): JSX.Element {
  return (
    <ul className="flex flex-col" aria-live="polite" aria-atomic="false">
      {devices.map((device) => (
        <SettingRow
          key={device.id}
          as="li"
          leading={
            <DecorativeIcon
              icon={deviceIcon(device.status)}
              className={DEVICE_ICON_TONE[device.status]}
            />
          }
          label={device.name}
          description={LATTICE_DEVICE_STATUS_COPY[device.status]}
          trailing={
            device.selected ? (
              <ControlGroup>
                <Chip variant="assist" icon={<CheckCircle2 />} selected asChild>
                  <span>In use</span>
                </Chip>
                <Button
                  variant={enabled ? 'secondary' : 'default'}
                  onClick={() => {
                    onEnabledChange(!enabled);
                  }}
                  disabled={switching}
                >
                  {enabled ? 'Turn off' : 'Turn on'}
                </Button>
              </ControlGroup>
            ) : (
              <Button
                variant="secondary"
                onClick={() => {
                  onChoose(device.id);
                }}
                disabled={choosing || device.status === 'revoked'}
              >
                Use this
              </Button>
            )
          }
        />
      ))}
    </ul>
  );
}
