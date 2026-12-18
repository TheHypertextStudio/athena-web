/** Resources behave the same on every kind of work: purpose, notes, parent resources, drops, viewers. */
import '@testing-library/jest-dom/vitest';

import { AttachmentOut, type InheritedResources } from '@docket/work/attachment-contract';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EntityMention } from '../../../src/lib/contracts/mention';
import {
  ResourcesTab,
  type ResourcesTabProps,
} from '../../../src/components/entity-detail/resources-tab';
import { resourceDropLinks } from '../../../src/components/entity-detail/resource-drop';
import { PURPOSE_LABEL } from '../../../src/components/entity-detail/resource-presentation';

afterEach(cleanup);

const ORG_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const PROJECT_ID = '01ARZ3NDEKTSV4RRFFQ69G5FC0';
const PROGRAM_ID = '01ARZ3NDEKTSV4RRFFQ69G5FC1';

interface ResourceSeed {
  readonly id: string;
  readonly subjectType?: AttachmentOut['subjectType'];
  readonly subjectId?: string;
  readonly kind?: AttachmentOut['kind'];
  readonly title: string;
  readonly url?: string | null;
  readonly mimeType?: string | null;
  readonly purpose?: AttachmentOut['purpose'];
  readonly note?: string;
}

function resource(seed: ResourceSeed): AttachmentOut {
  const kind = seed.kind ?? 'url';
  return AttachmentOut.parse({
    organizationId: ORG_ID,
    subjectType: 'project',
    subjectId: PROJECT_ID,
    kind,
    url: kind === 'url' ? 'https://example.test/' : null,
    sourceIntegrationId: null,
    externalId: null,
    metadata: null,
    fileName: kind === 'file' ? `${seed.title}.bin` : null,
    mimeType: null,
    byteSize: kind === 'file' ? 2048 : null,
    purpose: 'reference',
    note: '',
    createdAt: '2026-12-01T12:00:00.000Z',
    ...seed,
  });
}

function mention(url: string, label: string): EntityMention {
  return EntityMention.parse({
    key: `resource:${url}`,
    label,
    href: url,
    fields: ['description'],
    occurrences: 1,
    ref: { kind: 'external', url },
    resource: {
      id: '01ARZ3NDEKTSV4RRFFQ69G5FD0',
      organizationId: ORG_ID,
      provider: 'web',
      canonicalUrl: url,
      canonicalKey: `web:${url}`,
      externalId: null,
      resourceType: 'page',
      title: label,
      description: null,
      siteName: null,
      iconUrl: null,
      thumbnailUrl: null,
      mimeType: null,
      ownerLabel: null,
      externalUpdatedAt: null,
      unfurlStatus: 'pending',
      fetchedAt: null,
      createdAt: '2026-12-01T12:00:00.000Z',
      updatedAt: '2026-12-01T12:00:00.000Z',
    },
  });
}

function renderTab(overrides: Partial<ResourcesTabProps> = {}) {
  const props: ResourcesTabProps = {
    owner: { orgId: ORG_ID, subjectType: 'project', subjectId: PROJECT_ID },
    resources: [],
    canEdit: true,
    pending: false,
    error: null,
    onAdd: vi.fn(() => Promise.resolve()),
    onUpload: vi.fn(() => Promise.resolve()),
    onUpdate: vi.fn(() => Promise.resolve()),
    onRemove: vi.fn(),
    ...overrides,
  };
  render(<ResourcesTab {...props} />);
  return props;
}

/** The tab's own root, which takes drops when no detail pane surrounds it. */
function dropArea(): HTMLElement {
  const area = screen.getByRole('heading', { name: 'Resources' }).parentElement?.parentElement;
  if (!area) throw new Error('The Resources tab rendered without its drop area.');
  return area;
}

describe('Resources', () => {
  it('shows what each resource is for and why it matters', () => {
    renderTab({
      resources: [
        resource({
          id: '01ARZ3NDEKTSV4RRFFQ69G5FE0',
          title: 'Vendor contract',
          purpose: 'decision',
          note: 'Signed terms we cannot renegotiate.',
        }),
      ],
    });
    expect(screen.getByText(new RegExp(`^${PURPOSE_LABEL.decision} · `))).toBeInTheDocument();
    expect(screen.getByText('Signed terms we cannot renegotiate.')).toBeInTheDocument();
  });

  it('saves a new purpose and note for a resource', async () => {
    const user = userEvent.setup();
    const props = renderTab({
      resources: [resource({ id: '01ARZ3NDEKTSV4RRFFQ69G5FE1', title: 'Budget' })],
    });
    await user.click(screen.getByRole('button', { name: 'Edit Budget' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByRole('combobox'), 'question');
    await user.type(within(dialog).getByRole('textbox'), '  Who approves overruns?  ');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(props.onUpdate).toHaveBeenCalledWith('01ARZ3NDEKTSV4RRFFQ69G5FE1', {
      purpose: 'question',
      note: 'Who approves overruns?',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('keeps edits in the dialog when saving fails', async () => {
    const user = userEvent.setup();
    renderTab({
      resources: [resource({ id: '01ARZ3NDEKTSV4RRFFQ69G5FE2', title: 'Brief' })],
      onUpdate: vi.fn(() => Promise.reject(new Error('offline'))),
    });
    await user.click(screen.getByRole('button', { name: 'Edit Brief' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox'), 'Keep me');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox')).toHaveValue('Keep me');
  });

  it('adds a link with its purpose and note', async () => {
    const user = userEvent.setup();
    const props = renderTab();
    await user.click(screen.getByRole('button', { name: 'Add resource' }));
    await user.type(screen.getByRole('textbox', { name: 'Resource title' }), 'Style guide');
    await user.type(
      screen.getByRole('textbox', { name: 'Resource URL' }),
      'https://example.test/style',
    );
    await user.selectOptions(screen.getByRole('combobox'), 'guidance');
    await user.type(screen.getByPlaceholderText('Why it matters here'), 'Follow the tone section.');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(props.onAdd).toHaveBeenCalledWith({
      title: 'Style guide',
      url: 'https://example.test/style',
      purpose: 'guidance',
      note: 'Follow the tone section.',
    });
  });

  it('shows parent resources by reference, read-only, without repeating listed links', () => {
    const inherited: InheritedResources[] = [
      {
        subjectType: 'program',
        subjectId: PROGRAM_ID,
        name: 'Customer onboarding',
        items: [
          resource({
            id: '01ARZ3NDEKTSV4RRFFQ69G5FE3',
            subjectType: 'program',
            subjectId: PROGRAM_ID,
            title: 'Program charter',
            url: 'https://example.test/charter',
            purpose: 'guidance',
            note: 'Applies to every project here.',
          }),
          resource({
            id: '01ARZ3NDEKTSV4RRFFQ69G5FE4',
            subjectType: 'program',
            subjectId: PROGRAM_ID,
            title: 'Shared brief',
            url: 'https://example.test/brief',
          }),
        ],
      },
    ];
    renderTab({
      resources: [
        resource({
          id: '01ARZ3NDEKTSV4RRFFQ69G5FE5',
          title: 'Brief',
          url: 'https://example.test/brief?utm_source=mail',
        }),
      ],
      inherited,
      mentionedExternal: [
        mention('https://example.test/charter', 'Charter mention'),
        mention('https://example.test/fresh', 'Fresh mention'),
      ],
      hasProse: true,
    });
    const group = screen.getByRole('region', { name: 'From Customer onboarding' });
    expect(within(group).getByRole('link', { name: 'Customer onboarding' })).toHaveAttribute(
      'href',
      `/orgs/${ORG_ID}/programs/${PROGRAM_ID}?tab=resources`,
    );
    expect(within(group).getByText('Applies to every project here.')).toBeInTheDocument();
    expect(within(group).queryByText('Shared brief')).not.toBeInTheDocument();
    expect(within(group).queryByRole('button', { name: /Edit|Remove/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Charter mention')).not.toBeInTheDocument();
    expect(screen.getByText('Fresh mention')).toBeInTheDocument();
  });

  it('opens images in the viewer and PDFs in the browser viewer', async () => {
    const user = userEvent.setup();
    renderTab({
      resources: [
        resource({
          id: '01ARZ3NDEKTSV4RRFFQ69G5FE6',
          kind: 'file',
          title: 'Floor plan',
          mimeType: 'image/png',
        }),
        resource({
          id: '01ARZ3NDEKTSV4RRFFQ69G5FE7',
          kind: 'file',
          title: 'Invoice',
          mimeType: 'application/pdf',
        }),
      ],
    });
    const base = `/v1/orgs/${ORG_ID}/work-resources/project/${PROJECT_ID}`;
    expect(screen.getByRole('link', { name: 'Invoice' })).toHaveAttribute(
      'href',
      `${base}/01ARZ3NDEKTSV4RRFFQ69G5FE7/download?disposition=inline`,
    );
    await user.click(screen.getByRole('button', { name: 'Floor plan' }));
    const viewer = await screen.findByRole('dialog');
    expect(within(viewer).getByRole('img', { name: 'Floor plan' })).toHaveAttribute(
      'src',
      `${base}/01ARZ3NDEKTSV4RRFFQ69G5FE6/download?disposition=inline`,
    );
    expect(within(viewer).getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      `${base}/01ARZ3NDEKTSV4RRFFQ69G5FE6/download`,
    );
  });

  it('adds dropped files and links, and keeps a failed drop for retry', async () => {
    const onAdd = vi
      .fn<ResourcesTabProps['onAdd']>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    const props = renderTab({ onAdd });
    const area = dropArea();
    const file = new File(['x'], 'notes.txt', { type: 'text/plain' });
    fireEvent.drop(area, {
      dataTransfer: { files: [file], getData: () => '' },
    });
    expect(props.onUpload).toHaveBeenCalledWith(file);
    fireEvent.drop(area, {
      dataTransfer: {
        files: [],
        getData: (type: string) => (type === 'text/uri-list' ? 'https://example.test/spec' : ''),
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Retry example.test' }));
    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('ignores drops for readers who cannot edit', () => {
    const props = renderTab({ canEdit: false });
    const area = dropArea();
    fireEvent.drop(area, {
      dataTransfer: { files: [new File(['x'], 'a.txt')], getData: () => '' },
    });
    expect(props.onUpload).not.toHaveBeenCalled();
  });
});

describe('resourceDropLinks', () => {
  it('reads anchors and plain links, and refuses script URLs', () => {
    const data: Record<string, string> = {
      'text/html':
        '<a href="https://example.test/a">Spec</a><a href="javascript:alert(1)">Bad</a><a href="https://example.test/b"> </a>',
      'text/uri-list': '# comment\nhttps://example.test/c\nftp://example.test/d',
    };
    expect(resourceDropLinks({ getData: (type) => data[type] ?? '' })).toEqual([
      { url: 'https://example.test/a', title: 'Spec' },
      { url: 'https://example.test/b', title: 'example.test' },
      { url: 'https://example.test/c', title: 'example.test' },
    ]);
  });

  it('falls back to plain text and accepts in-app record paths', () => {
    const links = resourceDropLinks({
      getData: (type) => (type === 'text/plain' ? `/orgs/${ORG_ID}/tasks/1\nnot a link` : ''),
    });
    expect(links).toEqual([
      { url: `${window.location.origin}/orgs/${ORG_ID}/tasks/1`, title: window.location.hostname },
    ]);
  });
});
