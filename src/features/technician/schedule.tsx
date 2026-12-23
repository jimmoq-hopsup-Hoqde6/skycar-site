"use client";
import { useCallback, useState } from 'react';
import { TechnicianAvailability } from './availability';
import { TechnicianCalendar } from './calendar';
import { GoogleCalendar } from './google-calendar';

/** Usual hours and the calendar on one page. Saving hours, or a change from Google, refreshes the calendar. */
export function TechnicianSchedule() {
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(value => value + 1), []);
  return <TechnicianAvailability onSaved={refresh}><TechnicianCalendar version={version} /><GoogleCalendar onChange={refresh} /></TechnicianAvailability>;
}
