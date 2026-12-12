import '@testing-library/jest-dom/vitest';

import { Toaster, dismissAllNotices } from '@docket/ui/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { addPasskey, deletePasskey, listPasskeys, renamePasskey } = vi.hoisted(() => ({
  addPasskey: vi.fn(),
  deletePasskey: vi.fn(),
  listPasskeys: vi.fn(),
  renamePasskey: vi.fn(),
}));

vi.mock('../../../src/lib/auth-client', () => ({
  passkey: { addPasskey },
}));

vi.mock('../../../src/lib/api', () => ({
  api: {
    v1: {
      me: {
        passkeys: {
          $get: listPasskeys,
          ':id': { $patch: renamePasskey, $delete: deletePasskey },
        },
      },
    },
  },
}));

import { PasskeysSection } from '../../../src/components/settings/passkeys-section';

interface PasskeyFixture {
  id: string;
  name: string;
  deviceType: string;
  backedUp: boolean;
  transports: string[];
  aaguid: string | null;
  provider: string;
  createdAt: string | null;
  lastUsedAt: string | null;
}

const CREATED_AT = new Date('2026-08-30T17:00:00.000Z');

function passkeyFixture(overrides: Partial<PasskeyFixture>): PasskeyFixture {
  return {
    id: 'passkey-1',
    name: 'MacBook passkey',
    deviceType: 'singleDevice',
    backedUp: false,
    transports: ['internal'],
    aaguid: '00000000-0000-0000-0000-000000000000',
    provider: 'unknown',
    createdAt: CREATED_AT.toISOString(),
    lastUsedAt: null,
    ...overrides,
  };
}

function wrapper(): ({ children }: { children: ReactNode }) => JSX.Element {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }) => (
    <QueryClientProvider client={client}>
      {children}
      <Toaster />
    </QueryClientProvider>
  );
}

/** Answer every later list request with these records. */
function renderPasskeysResponse(records: PasskeyFixture[]): void {
  // A fresh response per call: a mutation invalidates the list, and a body can be read once.
  listPasskeys.mockImplementation(() =>
    Promise.resolve(
      new Response(JSON.stringify({ items: records }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
}

function renderPasskeys(records: PasskeyFixture[]): void {
  renderPasskeysResponse(records);
  render(<PasskeysSection />, { wrapper: wrapper() });
}

beforeEach(() => {
  addPasskey.mockReset().mockResolvedValue({ data: {}, error: null });
  deletePasskey
    .mockReset()
    .mockResolvedValue(new Response(JSON.stringify({ status: true, credentialId: 'credential' })));
  listPasskeys.mockReset();
  renamePasskey.mockReset().mockResolvedValue(new Response(JSON.stringify(passkeyFixture({}))));
});

afterEach(() => {
  dismissAllNotices();
  cleanup();
});

describe('PasskeysSection', () => {
  it('presents a failed enrollment as a notice without diagnostics', async () => {
    addPasskey.mockResolvedValue({
      data: null,
      error: { status: 500, code: 'internal', message: 'authenticator crashed' },
    });
    renderPasskeys([passkeyFixture({})]);

    fireEvent.click(await screen.findByRole('button', { name: 'Add passkey' }));

    const alert = await screen.findByRole('alert');
    expect(alert).not.toHaveTextContent('authenticator crashed');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('starts the platform ceremony from one Add passkey click without asking for a name', async () => {
    renderPasskeys([passkeyFixture({})]);

    fireEvent.click(await screen.findByRole('button', { name: 'Add passkey' }));

    await waitFor(() => {
      expect(addPasskey).toHaveBeenCalledWith();
    });
    expect(screen.queryByRole('dialog', { name: 'Add a passkey' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Name' })).not.toBeInTheDocument();
  });

  it('describes and illustrates each passkey by authenticator kind', async () => {
    renderPasskeys([
      passkeyFixture({
        id: 'synced',
        name: 'iCloud Keychain',
        deviceType: 'multiDevice',
        backedUp: true,
        transports: ['internal', 'hybrid'],
      }),
      passkeyFixture({ id: 'device', name: 'MacBook Touch ID' }),
      passkeyFixture({
        id: 'security-key',
        name: 'YubiKey',
        transports: ['usb', 'nfc'],
      }),
      passkeyFixture({ id: 'phone', name: 'Nearby phone', transports: ['hybrid'] }),
      passkeyFixture({ id: 'unknown', name: 'Other passkey', transports: [] }),
    ]);

    await screen.findByText('iCloud Keychain');

    const syncedRow = screen.getByText('iCloud Keychain').closest('li');
    const deviceRow = screen.getByText('MacBook Touch ID').closest('li');
    const keyRow = screen.getByText('YubiKey').closest('li');
    const phoneRow = screen.getByText('Nearby phone').closest('li');
    const unknownRow = screen.getByText('Other passkey').closest('li');
    expect(syncedRow).not.toBeNull();
    expect(deviceRow).not.toBeNull();
    expect(keyRow).not.toBeNull();
    expect(phoneRow).not.toBeNull();
    expect(unknownRow).not.toBeNull();
    if (!syncedRow || !deviceRow || !keyRow || !phoneRow || !unknownRow) return;

    expect(syncedRow).toHaveTextContent('Synced passkey');
    expect(within(syncedRow).getByTestId('CloudSyncOutlinedIcon')).toBeInTheDocument();
    expect(deviceRow).toHaveTextContent('Device passkey');
    expect(within(deviceRow).getByTestId('FingerprintIcon')).toBeInTheDocument();
    expect(keyRow).toHaveTextContent('Security key');
    expect(within(keyRow).getByTestId('UsbOutlinedIcon')).toBeInTheDocument();
    expect(phoneRow).toHaveTextContent('Nearby-device passkey');
    expect(within(phoneRow).getByTestId('PhonelinkLockOutlinedIcon')).toBeInTheDocument();
    expect(unknownRow).toHaveTextContent('Passkey');
    expect(within(unknownRow).getByTestId('KeyOutlinedIcon')).toBeInTheDocument();
  });

  it('keeps the generated name readable until the person chooses Rename', async () => {
    renderPasskeys([passkeyFixture({ name: 'Chrome on macOS' })]);

    await screen.findByText('Chrome on macOS');
    expect(screen.queryByRole('textbox', { name: 'Passkey name' })).not.toBeInTheDocument();

    const trigger = screen.getByRole('button', { name: 'Actions for Chrome on macOS' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));

    const name = screen.getByRole('textbox', { name: 'Passkey name' });
    expect(name).toHaveValue('Chrome on macOS');
    fireEvent.change(name, { target: { value: 'Personal MacBook' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(renamePasskey).toHaveBeenCalledWith({
        param: { id: 'passkey-1' },
        json: { name: 'Personal MacBook' },
      });
    });
  });

  it('names each passkey row after the provider that holds it', async () => {
    renderPasskeys([
      passkeyFixture({ id: 'gpm', name: 'Pixel 9', provider: 'google-password-manager' }),
      passkeyFixture({
        id: 'icloud',
        name: 'iCloud Keychain',
        backedUp: true,
        deviceType: 'multiDevice',
        provider: 'icloud-keychain',
      }),
      passkeyFixture({ id: 'hello', name: 'Work laptop', provider: 'windows-hello' }),
      passkeyFixture({
        id: 'yubi',
        name: 'YubiKey 5 Series with NFC',
        transports: ['usb', 'nfc'],
        provider: 'security-key',
      }),
    ]);

    const row = async (name: string): Promise<HTMLElement> => {
      const li = (await screen.findByText(name)).closest('li');
      if (!li) throw new Error(`no row for ${name}`);
      return li;
    };
    const gpm = await row('Pixel 9');
    expect(gpm).toHaveTextContent('Google Password Manager');
    expect(within(gpm).getByTestId('PasswordOutlinedIcon')).toBeInTheDocument();
    // Already named after its provider, so the supporting line says how it works instead.
    const icloud = await row('iCloud Keychain');
    expect(icloud).toHaveTextContent('Synced passkey');
    expect(within(icloud).getByTestId('CloudOutlinedIcon')).toBeInTheDocument();
    expect(await row('Work laptop')).toHaveTextContent('Windows Hello');
    expect(await row('YubiKey 5 Series with NFC')).toHaveTextContent('Security key');
  });

  it('opens the new passkey for naming with the detected default', async () => {
    const existing = passkeyFixture({});
    const created = passkeyFixture({
      id: 'passkey-2',
      name: 'Google Password Manager',
      provider: 'google-password-manager',
    });
    addPasskey.mockResolvedValue({ data: {}, error: null });
    renderPasskeys([existing]);
    await screen.findByText('MacBook passkey');
    renderPasskeysResponse([existing, created]);

    fireEvent.click(screen.getByRole('button', { name: 'Add passkey' }));

    expect(await screen.findByRole('dialog', { name: 'Name this passkey' })).toBeInTheDocument();
    const name = screen.getByRole('textbox', { name: 'Passkey name' });
    expect(name).toHaveValue('Google Password Manager');
    fireEvent.change(name, { target: { value: 'Pixel 9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(renamePasskey).toHaveBeenCalledWith({
        param: { id: 'passkey-2' },
        json: { name: 'Pixel 9' },
      });
    });
  });

  it('keeps the detected default when the person skips naming', async () => {
    const created = passkeyFixture({ id: 'passkey-2', name: 'iCloud Keychain' });
    addPasskey.mockResolvedValue({ data: {}, error: null });
    renderPasskeys([]);
    const add = await screen.findByRole('button', { name: 'Add passkey' });
    renderPasskeysResponse([created]);
    fireEvent.click(add);

    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(renamePasskey).not.toHaveBeenCalled();
  });

  it('shows when a passkey was last used', async () => {
    renderPasskeys([
      passkeyFixture({ lastUsedAt: new Date('2026-08-31T17:00:00.000Z').toISOString() }),
    ]);

    const row = (await screen.findByText('MacBook passkey')).closest('li');
    expect(row).toHaveTextContent('Used');
  });
});
