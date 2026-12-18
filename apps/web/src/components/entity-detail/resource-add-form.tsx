'use client';

import { Button, Input } from '@docket/ui/primitives';
import { useState, type JSX } from 'react';
import type { ResourceLinkInput } from '@/lib/use-work-resources';
import { ResourceDetailsFields, type ResourceDetails } from './resource-details-fields';

/** Props for {@link ResourceAddForm}. */
export interface ResourceAddFormProps {
  readonly pending: boolean;
  readonly onAdd: (input: ResourceLinkInput) => void;
}

const EMPTY_DETAILS: ResourceDetails = { purpose: 'reference', note: '' };

/** Add a link with what it is for in this work. */
export function ResourceAddForm({ pending, onAdd }: ResourceAddFormProps): JSX.Element {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [details, setDetails] = useState<ResourceDetails>(EMPTY_DETAILS);
  const ready = title.trim().length > 0 && url.trim().length > 0;
  return (
    <form
      className="bg-surface-container-low grid gap-3 rounded-xl p-4 @2xl:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        onAdd({ title: title.trim(), url: url.trim(), ...details, note: details.note.trim() });
        setTitle('');
        setUrl('');
        setDetails(EMPTY_DETAILS);
      }}
    >
      <Input
        variant="filled"
        controlSize="xl"
        aria-label="Resource title"
        placeholder="Resource title"
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
      />
      <Input
        variant="filled"
        controlSize="xl"
        aria-label="Resource URL"
        placeholder="https://"
        type="url"
        value={url}
        onChange={(event) => {
          setUrl(event.target.value);
        }}
      />
      <div className="grid gap-3 @2xl:col-span-2">
        <ResourceDetailsFields value={details} onChange={setDetails} disabled={pending} />
      </div>
      <Button type="submit" size="sm" className="min-h-10 w-fit" disabled={pending || !ready}>
        Add
      </Button>
    </form>
  );
}
