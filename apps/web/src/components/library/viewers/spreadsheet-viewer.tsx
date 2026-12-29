'use client';

/** Scrollable, sheet-selectable tabular preview for `.xlsx` and `.csv` spreadsheets. */
import {
  parseSpreadsheet,
  type ParsedSheet,
  type ParsedSpreadsheet,
} from '@docket/markdown-tree/office';
import { TableRows } from '@docket/ui/icons';
import { focusRing, Surface, surfaceToneColor } from '@docket/ui/primitives';
import { type JSX, type KeyboardEvent, useEffect, useState } from 'react';

import {
  ArtifactFallback,
  ArtifactFrame,
  ArtifactLoading,
  ArtifactTooLargeError,
  fetchArtifactBytes,
} from './artifact-frame';
import { useViewerHost } from './viewer-host-context';

/** Props for {@link SpreadsheetViewer}. */
export interface SpreadsheetViewerProps {
  /** Authorized URL returning the `.xlsx` or `.csv` file bytes. */
  readonly downloadUrl: string;
  /** Declared MIME type (`.xlsx`, `.csv`, or `.tsv`). */
  readonly mimeType: string;
  /** Accessible title describing the spreadsheet. */
  readonly title: string;
  /** Original filename for download fallbacks. */
  readonly fileName?: string | null | undefined;
}

const MAX_SPREADSHEET_BYTES = 15 * 1024 * 1024;

/** Render an uploaded `.xlsx` or `.csv` file as a bounded, sheet-selectable grid. */
export function SpreadsheetViewer({
  downloadUrl,
  mimeType,
  title,
  fileName,
}: SpreadsheetViewerProps): JSX.Element {
  const { state, sheetIndex, setSheetIndex } = useSpreadsheetWorkbook(downloadUrl, mimeType);
  const { bleed } = useViewerHost();

  if (state.kind === 'loading') return <ArtifactLoading label={`Loading ${title}`} />;
  if (state.kind === 'error') {
    const message =
      state.reason === 'too_large'
        ? 'This spreadsheet is too large to preview here.'
        : 'Could not preview this spreadsheet.';
    return <ArtifactFallback title={message} downloadUrl={downloadUrl} fileName={fileName} />;
  }

  const { sheets } = state.workbook;
  const activeSheet = sheets[sheetIndex] ?? sheets[0];
  if (!activeSheet) {
    return (
      <ArtifactFallback
        title="This spreadsheet has no readable sheets."
        downloadUrl={downloadUrl}
        fileName={fileName}
      />
    );
  }

  const rowCountLabel = `${activeSheet.totalRows} rows · ${activeSheet.totalCols} cols`;
  const multiSheet = sheets.length > 1;

  return (
    <ArtifactFrame
      ariaLabel={`Spreadsheet preview: ${title}`}
      meta={
        multiSheet ? (
          <SheetTabs sheets={sheets} activeIndex={sheetIndex} onSelect={setSheetIndex} />
        ) : (
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
            <TableRows aria-hidden className="size-3.5 shrink-0" />
            {rowCountLabel}
          </span>
        )
      }
      controls={
        multiSheet ? (
          <span
            className={`text-on-surface-variant text-label-medium hidden font-mono tabular-nums ${
              bleed ? '@5xl:inline' : '@md:inline'
            }`}
          >
            {rowCountLabel}
          </span>
        ) : undefined
      }
      footer={
        activeSheet.truncated ? (
          <span>
            Showing first {activeSheet.rows.length} of {activeSheet.totalRows} rows
            {activeSheet.totalCols > activeSheet.headers.length
              ? ` and ${activeSheet.headers.length} of ${activeSheet.totalCols} columns`
              : ''}
            . Download for the full workbook.
          </span>
        ) : undefined
      }
    >
      <SheetGrid sheet={activeSheet} bleed={bleed} />
    </ArtifactFrame>
  );
}

function useSpreadsheetWorkbook(downloadUrl: string, mimeType: string) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [sheetIndex, setSheetIndex] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: 'loading' });
    setSheetIndex(0);
    void fetchArtifactBytes(downloadUrl, MAX_SPREADSHEET_BYTES, controller.signal)
      .then((bytes) => {
        if (controller.signal.aborted) return;
        setState({ kind: 'ready', workbook: parseSpreadsheet(bytes, mimeType) });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const tooLarge = error instanceof ArtifactTooLargeError;
        setState({ kind: 'error', reason: tooLarge ? 'too_large' : 'failed' });
      });
    return () => {
      controller.abort();
    };
  }, [downloadUrl, mimeType]);

  return { state, sheetIndex, setSheetIndex };
}

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly workbook: ParsedSpreadsheet }
  | { readonly kind: 'error'; readonly reason: 'too_large' | 'failed' };

interface SheetTabsProps {
  readonly sheets: readonly ParsedSheet[];
  readonly activeIndex: number;
  readonly onSelect: (index: number) => void;
}

function SheetTabs({ sheets, activeIndex, onSelect }: SheetTabsProps): JSX.Element {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key) || sheets.length === 0) return;
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    );
    if (tabs.length === 0) return;
    const current = tabs.findIndex((tab) => tab === document.activeElement);
    const startIndex = current >= 0 ? current : activeIndex;
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    let next: number;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else if (event.key === 'ArrowRight')
      next = (startIndex + (rtl ? -1 : 1) + tabs.length) % tabs.length;
    else next = (startIndex + (rtl ? 1 : -1) + tabs.length) % tabs.length;
    const target = tabs[next];
    if (!target) return;
    event.preventDefault();
    target.focus();
    onSelect(next);
  };

  return (
    <div
      role="tablist"
      aria-label="Workbook sheets"
      onKeyDown={handleKeyDown}
      className="bg-surface-container flex max-w-full min-w-0 gap-0.5 overflow-x-auto rounded-lg p-0.5"
    >
      {sheets.map((sheet, index) => {
        const selected = index === activeIndex;
        return (
          <button
            key={`${sheet.name}-${index}`}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className={`text-label-large coarse:h-10 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 whitespace-nowrap transition-colors ${focusRing} ${
              selected
                ? 'bg-secondary-container text-on-secondary-container'
                : 'text-on-surface hover:bg-on-surface/8'
            }`}
            onClick={() => {
              onSelect(index);
            }}
          >
            <TableRows aria-hidden className="size-3.5 shrink-0" />
            {sheet.name}
          </button>
        );
      })}
    </div>
  );
}

interface SheetGridProps {
  readonly sheet: ParsedSheet;
  readonly bleed: boolean;
}

function SheetGrid({ sheet, bleed }: SheetGridProps): JSX.Element {
  if (sheet.headers.length === 0) {
    return (
      <Surface tone="page" shape="none" className="text-on-surface-variant text-body-medium p-4">
        This sheet is empty.
      </Surface>
    );
  }
  return (
    <Surface
      tone="page"
      shape="none"
      className={bleed ? 'min-h-0 flex-1 overflow-auto' : 'max-h-[75dvh] overflow-auto'}
    >
      <table className="text-body-small w-full border-collapse text-left">
        <thead className="sticky top-0 z-10" style={{ backgroundColor: surfaceToneColor('card') }}>
          <tr>
            <th
              scope="col"
              className="text-on-surface-variant text-label-medium w-10 px-2 py-2 text-right font-mono tabular-nums"
            >
              #
            </th>
            {sheet.headers.map((header, colIndex) => (
              <th
                key={colIndex}
                scope="col"
                className={`text-on-surface text-label-large px-3 py-2 whitespace-nowrap ${
                  sheet.numericColumns[colIndex] ? 'text-right' : 'text-left'
                }`}
              >
                {header === '' ? `Col ${colIndex + 1}` : header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="even:bg-surface-container-low/60">
              <td className="text-on-surface-variant text-label-medium px-2 py-1.5 text-right font-mono tabular-nums">
                {rowIndex + 1}
              </td>
              {sheet.headers.map((_header, colIndex) => {
                const value = row[colIndex] ?? '';
                const numeric = sheet.numericColumns[colIndex] === true;
                return (
                  <td
                    key={colIndex}
                    className={`text-on-surface max-w-64 truncate px-3 py-1.5 whitespace-nowrap ${
                      numeric ? 'text-right font-mono tabular-nums' : 'text-left'
                    }`}
                    title={value.length > 28 ? value : undefined}
                  >
                    {value}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Surface>
  );
}
