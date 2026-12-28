/** Suggested logical grouping of calendar layers derived from connected sources. */
export interface CalendarGroupSuggestion {
  key: string;
  title: string;
  layerIds: readonly string[];
}

/** Partial update accepted for a logical calendar source group. */
export interface LogicalCalendarGroupPatch {
  selected?: boolean;
  visibleByDefault?: boolean;
  preferredLayerId?: string;
}
