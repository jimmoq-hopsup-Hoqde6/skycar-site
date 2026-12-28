import Link from "next/link";
import type { RefObject } from "react";
import type { Colour } from "@/domain/vehicle/identify";
import { homeView, partLabel, photoSteps } from "@/domain/quoting/panels";
import { shapePlacement, vehicleShapes, vehicleWording, type Vehicle } from "@/domain/quoting/vehicles";
import { scanSummary } from "@/domain/quoting/photo-scan";
import { viewLabel } from "@/domain/quoting/repair-photos";
import { CarPicture } from "./car-paint";
import type { PhotoCheckState } from "./photo-check";
import { Rings } from "./rings";

export type PanelView = "wide" | "close";
export const PANEL_VIEWS: readonly PanelView[] = ["wide", "close"];
type Shown = { url: string; check?: PhotoCheckState };

/** The chosen panel, lit up on the customer's own style of car. */
function ChosenPanel({ vehicle, panel, colour }: { vehicle: Vehicle; panel: string; colour: Colour | null }) {
  const view = homeView(panel), place = shapePlacement(vehicle, view);
  return <svg className="chosen-car" viewBox="0 0 1000 562.5" role="img" aria-label={`${vehicleWording(vehicle, partLabel(panel))} highlighted on your car`}>
    <g transform={view === "left" ? "translate(1000 0) scale(-1 1)" : undefined}>
      <CarPicture vehicle={vehicle} view={view} colour={colour} id="chosen-car-colour"/>
      {vehicleShapes(vehicle, view).filter(shape => shape.key === panel).map(shape => <path key={shape.key} d={shape.path}
        transform={`scale(${place.scale}) translate(${place.x} ${place.y})`} className="chosen-shape"/>)}
    </g>
  </svg>;
}

function CheckedPhoto({ view, photo, onRetake }: { view: PanelView; photo: Shown; onRetake: () => void }) {
  const scan = typeof photo.check === "object" ? photo.check : null, checking = photo.check === "checking";
  return <figure className="panel-photo">
    <div className="panel-photo-frame"><div className="ringed" data-checking={checking ? "yes" : undefined}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the customer's own photo */}
      <img src={photo.url} alt={viewLabel[view]}/>
      {scan?.status === "found" && <Rings marks={scan.marks}/>}
      {checking && <span className="scan-light" aria-hidden="true"/>}
    </div></div>
    <figcaption><strong>{viewLabel[view]}</strong><button type="button" className="car-link" onClick={onRetake} aria-label={`Retake ${viewLabel[view].toLowerCase()}`}>Retake</button></figcaption>
    <p role="status">{checking ? "Scanning your photo…" : scan ? scanSummary(scan) : photo.check === "failed" ? "We couldn’t check this photo. That’s fine, a technician will look at it." : ""}</p>
  </figure>;
}

/** Step 2: the two photos of the panel the customer chose on the car, and a question when the scan sees another panel. */
export function PanelPhotos({ vehicle, colour, panel, title, photos, seenPanel, questionRef, help, onPhoto, onRetake, onChangePanel, onKeep, onUseSeen }: {
  vehicle: Vehicle; colour: Colour | null; panel: string; title: string; photos: Partial<Record<PanelView, Shown>>;
  seenPanel: string | null; questionRef: RefObject<HTMLElement | null>; help: string;
  onPhoto: (input: HTMLInputElement, view: PanelView) => void; onRetake: (view: PanelView) => void;
  onChangePanel: () => void; onKeep: () => void; onUseSeen: (panel: string) => void;
}) {
  const next = PANEL_VIEWS.find(view => !photos[view]);
  const name = (key: string) => vehicleWording(vehicle, partLabel(key)).toLowerCase();
  const tips = photoSteps(panel, "scratch");
  return <>
    <div className="chosen-panel">
      <ChosenPanel vehicle={vehicle} panel={panel} colour={colour}/>
      <div><strong><span aria-hidden="true">✓ </span>{title}</strong><button type="button" className="car-link" onClick={onChangePanel}>Change panel</button></div>
    </div>

    {seenPanel && <section ref={questionRef} tabIndex={-1} className="panel-question" role="alert">
      <h2>Is this the {name(panel)}?</h2>
      <p>You chose the {name(panel)}, but the photo looks like the {name(seenPanel)}. Left and right are from the driver’s seat.</p>
      <button type="button" className="primary" onClick={onKeep}>Yes, it’s the {name(panel)}</button>
      <button type="button" className="secondary" onClick={() => onUseSeen(seenPanel)}>No, it’s the {name(seenPanel)}</button>
    </section>}

    {next && <section className="panel-next" aria-labelledby="panel-next-title">
      <small>Photo {next === "wide" ? 1 : 2} of 2</small>
      <h2 id="panel-next-title">{next === "wide" ? "Photograph the whole panel" : "Now a close-up of the damage"}</h2>
      <p>{tips.find(step => step.id === next)?.tip}</p>
      <div className="panel-actions">{[true, false].map(camera => <label key={String(camera)} className={camera ? "cam-file" : "cam-file cam-library"}>{camera ? "Take photo" : "Use existing photo"}
        <input type="file" accept="image/*" capture={camera ? "environment" : undefined} onChange={event => onPhoto(event.currentTarget, next)}/></label>)}</div>
      {next === "wide" && <p className="scan-notice">Your photo is sent to Anthropic’s AI to find the damage. Leave number plates and people out if you can. <Link href="/privacy" target="_blank">Privacy</Link></p>}
    </section>}
    <p className="cam-help" role="status">{help}</p>

    {(photos.wide || photos.close) && <div className="panel-pair">{PANEL_VIEWS.map(view => {
      const photo = photos[view];
      return photo && <CheckedPhoto key={view} view={view} photo={photo} onRetake={() => onRetake(view)}/>;
    })}</div>}
  </>;
}
