"use client";
// The regular cleans on /care/plans: how often, then a package. The price comes once we know the car and the area.
import Link from "next/link";
import { useState } from "react";
import { CLEANING_PACKAGES, durationText } from "@/domain/care/cleaning.mjs";
import { CleanOften } from "./clean-often";
import { CleaningIncludes } from "./cleaning-includes";

export function PlanPicker({ car }: { car?: string }) {
  const [weeks, setWeeks] = useState<number | null>(4);
  return <>
    <CleanOften weeks={weeks} onChange={setWeeks} once={false}/>
    <div className="plans-grid">{CLEANING_PACKAGES.filter(item => item.regular).map(item => <section className="clean-card" key={item.id} aria-labelledby={`plan-${item.id}`}>
      <div className="clean-head"><div><h2 id={`plan-${item.id}`}>{item.name}</h2><p>{item.detail}</p></div><span className="clean-time">About {durationText(item.minutes)}</span></div>
      <CleaningIncludes item={item}/>
      <Link className="clean-button" href={`/care/scan?for=cleaning&package=${item.id}&every=${weeks}${car ? `&car=${car}` : ""}`} aria-label={`See my price: ${item.name}`}>See my price</Link>
    </section>)}</div>
  </>;
}
