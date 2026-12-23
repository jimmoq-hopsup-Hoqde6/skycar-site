"use client";
import { useCallback, useState } from 'react';
import { TechnicianAvailability } from './availability';
import { TechnicianCalendar } from './calendar';

/** Usual hours and the calendar on one page. Saving hours refreshes the calendar. */
export function TechnicianSchedule() {
  const [version, setVersion] = useState(0);
  const saved = useCallback(() => setVersion(value => value + 1), []);
  return <TechnicianAvailability onSaved={saved}><TechnicianCalendar version={version} /></TechnicianAvailability>;
}
