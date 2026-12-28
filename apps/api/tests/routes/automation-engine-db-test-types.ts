/** Helper types for `automation-engine-db.test.ts`. */

/** Action payload captured by the fake mail applier. */
export interface RecordedMailAction {
  kind: string;
}

/** Mail invocation recorded by the fake mail applier in automation tests. */
export interface RecordedMail {
  organizationId: string;
  integrationId: string;
  threadId: string;
  action: RecordedMailAction;
}
