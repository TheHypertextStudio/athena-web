import { describe, expect, it } from 'vitest';

import {
  asScalar,
  filterRows,
  labelForValue,
  optionsFor,
  type FieldCatalog,
  type FieldDescriptor,
  type ViewFilterTerm,
} from '../src/view-fields';

interface Row {
  readonly title: string;
  readonly lead: string | null;
  readonly due: string | null;
  readonly usedBy: readonly string[];
}

const ROWS: readonly Row[] = [
  { title: 'Spring schedule', lead: 'ana', due: '2027-01-05', usedBy: ['launch', 'billing'] },
  { title: 'Venue booking', lead: 'ben', due: '2027-02-01', usedBy: ['launch'] },
  { title: 'Sign order', lead: null, due: null, usedBy: [] },
];

const CATALOG: FieldCatalog<Row> = [
  { key: 'title', label: 'Title', type: 'text', accessor: (row) => row.title },
  { key: 'lead', label: 'Lead', type: 'relation', accessor: (row) => row.lead },
  { key: 'due', label: 'Due', type: 'date', accessor: (row) => row.due },
  {
    key: 'usedBy',
    label: 'Used by',
    type: 'relation',
    accessor: (row) => row.usedBy[0] ?? null,
    values: (row) => ['', ...row.usedBy],
  },
];

/** The titles left after filtering by these terms. */
function kept(...terms: readonly ViewFilterTerm[]): readonly string[] {
  return filterRows(ROWS, terms, CATALOG).map((row) => row.title.split(' ')[0] ?? '');
}

describe('filtering by a field with one value', () => {
  it.each([
    ['eq', 'ana', ['Spring']],
    ['neq', 'ana', ['Venue', 'Sign']],
    ['in', ['ana', 'ben'], ['Spring', 'Venue']],
    ['in', 'ben', ['Venue']],
    ['in', null, []],
    ['nin', ['ana', null], ['Venue', 'Sign']],
  ] as const)('lead %s %j keeps %j', (op, value, titles) => {
    expect(kept({ field: 'lead', op, value })).toEqual(titles);
  });

  it('never counts a missing date as before or after another', () => {
    expect(kept({ field: 'due', op: 'gt', value: '2027-01-10' })).toEqual(['Venue']);
    expect(kept({ field: 'due', op: 'lt', value: '2027-01-10' })).toEqual(['Spring']);
    expect(kept({ field: 'due', op: 'lt', value: null })).toEqual([]);
  });

  it('finds text in any case, and keeps every row when there is no text to find', () => {
    expect(kept({ field: 'title', op: 'contains', value: 'VENUE' })).toEqual(['Venue']);
    expect(kept({ field: 'lead', op: 'contains', value: 'an' })).toEqual(['Spring']);
    expect(kept({ field: 'title', op: 'contains', value: null })).toHaveLength(3);
  });
});

describe('filtering by a field with several values', () => {
  it.each([
    ['eq', 'billing', ['Spring']],
    ['eq', null, []],
    ['neq', 'billing', ['Venue', 'Sign']],
    ['neq', null, ['Spring', 'Venue', 'Sign']],
    ['in', ['billing', 'hiring'], ['Spring']],
    ['nin', ['launch'], ['Sign']],
    ['contains', 'LAUN', ['Spring', 'Venue']],
    ['contains', null, ['Spring', 'Venue', 'Sign']],
    ['gt', 'a', ['Spring', 'Venue', 'Sign']],
  ] as const)('usedBy %s %j keeps %j', (op, value, titles) => {
    expect(kept({ field: 'usedBy', op, value })).toEqual(titles);
  });

  it('does not match the blank values a row may carry', () => {
    expect(kept({ field: 'usedBy', op: 'eq', value: '' })).toEqual([]);
  });
});

describe('combining filters', () => {
  it('keeps rows that pass every filter', () => {
    expect(
      kept(
        { field: 'usedBy', op: 'eq', value: 'launch' },
        { field: 'lead', op: 'eq', value: 'ben' },
      ),
    ).toEqual(['Venue']);
  });

  it('keeps every row for no filters or a field the list does not have', () => {
    expect(kept()).toHaveLength(3);
    expect(kept({ field: 'retired', op: 'eq', value: 'x' })).toHaveLength(3);
  });
});

describe('naming a value', () => {
  const lead: FieldDescriptor<Row> = {
    key: 'lead',
    label: 'Lead',
    type: 'relation',
    accessor: (row) => row.lead,
  };

  it('uses the field’s own label, then an option’s, then the value itself', () => {
    const options = [{ value: 'ana', label: 'Ana' }];
    expect(labelForValue({ ...lead, resolveLabel: (value) => `@${value}` }, 'ana')).toBe('@ana');
    expect(labelForValue({ ...lead, options }, 'ana')).toBe('Ana');
    expect(labelForValue({ ...lead, resolveOptions: () => options }, 'ana')).toBe('Ana');
    expect(labelForValue({ ...lead, options }, 'gone')).toBe('gone');
    expect(optionsFor(lead)).toEqual([]);
  });

  it('reads numbers and booleans as text, and anything else as no value', () => {
    expect([3, true, undefined, { id: 'x' }].map(asScalar)).toEqual(['3', 'true', null, null]);
  });
});
