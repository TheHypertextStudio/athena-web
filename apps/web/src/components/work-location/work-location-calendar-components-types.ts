import type { WorkLocationCalendarRegion } from './work-location-calendar-model';

/** Drag or resize gesture emitted for a timed work-location region. */
export interface WorkLocationTimedEditRequest {
  readonly region: WorkLocationCalendarRegion;
  readonly mode: 'move' | 'resize-start' | 'resize-end';
  readonly sourceDate: string;
  readonly sourceStartMinutes: number;
  readonly sourceEndMinutes: number;
  readonly targetDate: string;
  readonly startMinutes: number;
  readonly endMinutes: number;
}
