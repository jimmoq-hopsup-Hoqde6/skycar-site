"use client";
import { TechnicianAvailability } from './availability';
import { GoogleCalendar } from './google-calendar';

/** Usual hours and the Google connection. Jobs and blocked time are in the week calendar. */
export function TechnicianSchedule() {
  return <TechnicianAvailability><GoogleCalendar /></TechnicianAvailability>;
}
