"use client";

// A real Skycar repair with its before and after photos (from Marcel's live demo), then the sample booking.

import Link from "next/link";
import { useMemo, useState } from "react";
import { REPAIR_CHOICES, formatCents, repairExampleJob, type RepairChoice } from "@/domain/quoting/demo";
import { DemoJourney, isDemoStep } from "./demo-journey";
import { useStep } from "./use-step";
import "./quote-screen.css";
import "./demo-journey.css";
import { SkycarLogo } from "@/components/skycar-logo";

const PHOTOS = [
  ["repair-damage.webp", "Before: scuffed bumper"],
  ["repair-finish-wide.webp", "After: bumper repainted"],
  ["repair-guard-before.webp", "Before: small guard scratch"],
  ["repair-finish-detail.webp", "After brush touch: a fine line remains up close"],
] as const;

export function RepairExample({ photoBase }: { photoBase: string | null }) {
  const [step, go] = useStep();
  const [choice, setChoice] = useState<RepairChoice>("bumper");
  const job = useMemo(() => repairExampleJob(choice), [choice]);
  return <div className="quote-screen"><article>
    <header><SkycarLogo/><span>Real repair example</span></header>
    {isDemoStep(step) ? <DemoJourney job={job} step={step} go={go} onRestart={() => go("")}/> : <section aria-labelledby="repair-title">
      <div className="cam-title"><h1 id="repair-title">A real repair, start to finish</h1><p>Silver Subaru, front right corner. Example prices.</p></div>
      <div className="demo-body">
        <div className="repair-photos">{PHOTOS.map(([file, caption]) => <figure key={file}><RepairPhoto src={photoBase && `${photoBase}/${file}`} alt={caption}/><figcaption>{caption}</figcaption></figure>)}</div>
        <h2>What about the small guard scratch?</h2>
        <div className="demo-options">{REPAIR_CHOICES.map(item => <button type="button" key={item.id} aria-pressed={choice === item.id} onClick={() => setChoice(item.id)}>
          <span className="demo-offer-top"><b>{item.name}</b><strong>{formatCents(repairExampleJob(item.id).low_cents!)}</strong></span><small>{item.detail}</small>{item.saving && <em>{item.saving}</em>}
        </button>)}</div>
        <p className="demo-total"><span>Total</span><strong aria-live="polite">{formatCents(job.low_cents!)}</strong></p>
        <button type="button" className="primary" onClick={() => go("offers")}>See sample technician offers</button>
        <div className="estimate-foot"><Link href="/care/quote">Try it with your own car</Link></div>
      </div>
    </section>}
  </article></div>;
}

function RepairPhoto({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <div className="repair-missing">Photo unavailable</div>;
  // eslint-disable-next-line @next/next/no-img-element -- published outside this repository, see repairPhotoBase
  return <img src={src} alt={alt} referrerPolicy="no-referrer" onError={() => setFailed(true)}/>;
}
