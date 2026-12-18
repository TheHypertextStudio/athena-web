'use client';

/** The text fields of calendar quick create: the title and the optional details. */
import { type WorkPlaceOut } from '@docket/planning/work-location-contract';
import { Input, Select, Textarea } from '@docket/ui/primitives';
import { type JSX, type RefObject, useId } from 'react';

/** Props for {@link CreateBlockTitleField}. */
export interface CreateBlockTitleFieldProps {
  readonly value: string;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onChange: (title: string) => void;
}

/**
 * The quick-create title, labelled for assistive technology and marked invalid while blank.
 *
 * @param props - See {@link CreateBlockTitleFieldProps}.
 * @returns The labelled title input.
 */
export function CreateBlockTitleField({
  value,
  inputRef,
  onChange,
}: CreateBlockTitleFieldProps): JSX.Element {
  const id = useId();
  return (
    <label htmlFor={id} className="block">
      <span className="sr-only">Title</span>
      <Input
        id={id}
        ref={inputRef}
        value={value}
        aria-invalid={!value.trim()}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        placeholder="Add title"
        className="text-title-large h-11 rounded-none border-x-0 border-t-0 px-0 aria-invalid:ring-0"
      />
    </label>
  );
}

/** Props for {@link CreateBlockDetailsFields}. */
export interface CreateBlockDetailsFieldsProps {
  readonly description: string;
  readonly location: string;
  readonly workPlaceId: string;
  readonly workPlaces: readonly WorkPlaceOut[];
  readonly onDescriptionChange: (description: string) => void;
  readonly onLocationChange: (location: string) => void;
  readonly onWorkPlaceChange: (workPlaceId: string) => void;
}

const FIELD_LABEL_CLASS = 'flex flex-col gap-1';
const FIELD_CAPTION_CLASS = 'text-label-large text-on-surface-variant';

/**
 * The optional description, location, and saved place of a quick-create block.
 *
 * @param props - See {@link CreateBlockDetailsFieldsProps}.
 * @returns The labelled detail fields.
 */
export function CreateBlockDetailsFields(props: CreateBlockDetailsFieldsProps): JSX.Element {
  const id = useId();
  return (
    <div className="flex flex-col gap-3">
      <label htmlFor={`${id}-description`} className={FIELD_LABEL_CLASS}>
        <span className={FIELD_CAPTION_CLASS}>Description</span>
        <Textarea
          id={`${id}-description`}
          rows={3}
          value={props.description}
          onChange={(event) => {
            props.onDescriptionChange(event.target.value);
          }}
          placeholder="Add description"
        />
      </label>
      <label htmlFor={`${id}-location`} className={FIELD_LABEL_CLASS}>
        <span className={FIELD_CAPTION_CLASS}>Location</span>
        <Input
          id={`${id}-location`}
          value={props.location}
          onChange={(event) => {
            props.onLocationChange(event.target.value);
          }}
          placeholder="Add location"
        />
      </label>
      <label className={FIELD_LABEL_CLASS}>
        <span className={FIELD_CAPTION_CLASS}>Saved place</span>
        <Select
          value={props.workPlaceId}
          onChange={(event) => {
            props.onWorkPlaceChange(event.target.value);
          }}
        >
          <option value="">No saved place</option>
          {props.workPlaces.map((place) => (
            <option key={place.id} value={place.id}>
              {place.name}
            </option>
          ))}
        </Select>
      </label>
    </div>
  );
}
