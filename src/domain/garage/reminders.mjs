// What's coming up for an owner's cars (#170). Pure, so the Garage and tests agree.
export const REMINDER_FIELDS = Object.freeze({
  rego_expires_on: 'Rego renewal',
  service_due_on: 'Service due',
  insurance_renews_on: 'Insurance renewal',
});
export const WINDOW_DAYS = 60;

const DAY = 86400000;
function daysBetween(fromIso, toIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY);
}

// Today in Adelaide as YYYY-MM-DD.
export function adelaideToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// reminders: rows from vehicle_reminders; vehicles: [{id, make, model, archived_at}].
// Returns overdue and next-60-day items, soonest first.
export function upcomingReminders(reminders, vehicles, today, windowDays = WINDOW_DAYS) {
  const active = new Map(vehicles.filter(v => !v.archived_at).map(v => [v.id, v]));
  const items = [];
  for (const row of reminders) {
    const vehicle = active.get(row.vehicle_id);
    if (!vehicle) continue;
    for (const [field, label] of Object.entries(REMINDER_FIELDS)) {
      const due = row[field];
      if (typeof due !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(due)) continue;
      const days = daysBetween(today, due);
      if (days > windowDays) continue;
      items.push({ vehicleId: vehicle.id, vehicle: `${vehicle.make} ${vehicle.model}`, field, label, due, days, overdue: days < 0 });
    }
  }
  return items.sort((a, b) => a.days - b.days || a.vehicle.localeCompare(b.vehicle));
}

export function dueText(days) {
  if (days < -1) return `${-days} days overdue`;
  if (days === -1) return '1 day overdue';
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  return `In ${days} days`;
}
