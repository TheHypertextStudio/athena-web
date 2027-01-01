/**
 * Which composer each unsent upload was attached to.
 *
 * @remarks
 * The server keeps a private draft per person and workspace, with no record of the comment or update
 * box it was chosen in. A box recovers only the drafts recorded here, so a file never reappears in
 * another task, project or workspace where it could be posted by mistake. The record is per browser:
 * a draft opened elsewhere stays private on the server until it expires.
 */
const STORAGE_KEY = 'docket:draft-files';

/** Server drafts expire after seven days, so records older than that are dropped. */
const LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Record the box an uploaded draft was attached to.
 *
 * @param box - The composer's identity, unique across workspaces.
 * @param id - The draft attachment's id.
 */
export function rememberDraftFile(box: string, id: string): void {
  write({ ...read(), [id]: { box, at: Date.now() } });
}

/**
 * Drop the records of drafts that were posted or discarded.
 *
 * @param ids - The draft attachment ids.
 */
export function forgetDraftFiles(ids: readonly string[]): void {
  const gone = new Set(ids);
  write(Object.fromEntries(Object.entries(read()).filter(([id]) => !gone.has(id))));
}

/**
 * The drafts attached to one box.
 *
 * @param box - The composer's identity.
 * @returns The ids recorded for that box.
 */
export function draftFilesIn(box: string): ReadonlySet<string> {
  return new Set(
    Object.entries(read())
      .filter(([, record]) => record.box === box)
      .map(([id]) => id),
  );
}

/** The box a draft belongs to, and when it was recorded. */
interface DraftRecord {
  readonly box: string;
  readonly at: number;
}

function read(): Record<string, DraftRecord> {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<
      string,
      DraftRecord
    >;
    const oldest = Date.now() - LIFETIME_MS;
    return Object.fromEntries(Object.entries(stored).filter(([, record]) => record.at > oldest));
  } catch {
    // Storage can be blocked or hold something else; no record means nothing is recovered.
    return {};
  }
}

function write(records: Record<string, DraftRecord>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Without storage the file is still attached; it is only not recovered after a reload.
  }
}
