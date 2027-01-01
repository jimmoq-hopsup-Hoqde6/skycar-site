"use client";
// Once, or every few weeks (D-042). Nothing is charged ahead, and the customer sees that where they choose.
import { PLAN_WEEKS } from "@/domain/care/cleaning.mjs";

export function CleanOften({ weeks, onChange, once = true }: { weeks: number | null; onChange: (weeks: number | null) => void; once?: boolean }) {
  return <fieldset className="clean-often"><legend>How often?</legend>
    <div>{[...(once ? [null] : []), ...PLAN_WEEKS].map(value => <label key={value ?? "once"}><input type="radio" name="often" checked={weeks === value} onChange={() => onChange(value)}/>{value ? `Every ${value} weeks` : "Just once"}</label>)}</div>
    {weeks && <p>We remind you a week before each clean. You only pay for the ones you book, and you can skip or stop any time.</p>}
  </fieldset>;
}
