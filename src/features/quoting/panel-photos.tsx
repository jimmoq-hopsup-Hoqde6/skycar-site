import Link from "next/link";
import type { RefObject } from "react";
import type { Colour } from "@/domain/vehicle/identify";
import { UNSURE_PANEL, homeView, partLabel } from "@/domain/quoting/panels";
import { shapePlacement, vehicleShapes, vehicleWording, type Vehicle } from "@/domain/quoting/vehicles";
import { scanSummary, type PhotoRequest } from "@/domain/quoting/photo-scan";
import { PHOTO_VIEWS, photoLabel, viewLabel, type PhotoView } from "@/domain/quoting/repair-photos";
import { CarPicture } from "./car-paint";
import type { PhotoCheckState } from "./photo-check";
import { Rings } from "./rings";

type Shown = { url: string; check?: PhotoCheckState };

/** The chosen panel, lit up on the customer's own style of car. */
function ChosenPanel({ vehicle, panel, colour }: { vehicle: Vehicle; panel: string; colour: Colour | null }) {
  const view = homeView(panel), place = shapePlacement(vehicle, view);
  return <svg className="chosen-car" viewBox="0 0 1000 562.5" role="img" aria-label={panel === UNSURE_PANEL ? "Your car, with no panel chosen" : `${vehicleWording(vehicle, partLabel(panel))} highlighted on your car`}>
    <g transform={view === "left" ? "translate(1000 0) scale(-1 1)" : undefined}>
      <CarPicture vehicle={vehicle} view={view} colour={colour} id="chosen-car-colour"/>
      {vehicleShapes(vehicle, view).filter(shape => shape.key === panel).map(shape => <path key={shape.key} d={shape.path}
        transform={`scale(${place.scale}) translate(${place.x} ${place.y})`} className="chosen-shape"/>)}
    </g>
  </svg>;
}

function CheckedPhoto({ view, photo, asked, alone, onRetake }: { view: PhotoView; photo: Shown; asked: boolean; alone: boolean; onRetake: () => void }) {
  const scan = typeof photo.check === "object" ? photo.check : null, checking = photo.check === "checking";
  return <figure className="panel-photo">
    <div className="panel-photo-frame"><div className="ringed" data-checking={checking ? "yes" : undefined}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the customer's own photo */}
      <img src={photo.url} alt={photoLabel(view, alone ? 1 : 2)}/>
      {scan?.status === "found" && <Rings marks={scan.marks}/>}
      {checking && <span className="scan-light" aria-hidden="true"/>}
    </div></div>
    <figcaption><strong>{photoLabel(view, alone ? 1 : 2)}</strong><button type="button" className="car-link" onClick={onRetake} aria-label={alone ? "Retake your photo" : `Retake ${viewLabel[view].toLowerCase()}`}>Retake</button></figcaption>
    <p role="status">{asked ? "" : checking ? "Scanning your photo…" : scan ? scanSummary(scan) : photo.check === "failed" ? "We couldn’t check this photo. That’s fine, a technician will look at it." : ""}</p>
  </figure>;
}

function PhotoButtons({ onPhoto }: { onPhoto: (input: HTMLInputElement) => void }) {
  return <div className="panel-actions">{[true, false].map(camera => <label key={String(camera)} className={camera ? "cam-file" : "cam-file cam-library"}>{camera ? "Take photo" : "Use existing photo"}
    <input type="file" accept="image/*" capture={camera ? "environment" : undefined} onChange={event => onPhoto(event.currentTarget)}/></label>)}</div>;
}

/**
 * Step 2: a photo of the panel the customer chose on the car. One clear photo is enough. The scan asks when it sees
 * another panel, and says which other view would help when it can't tell enough from the first.
 */
export function PanelPhotos({ vehicle, colour, panel, title, photos, shared, seenPanel, request, unpriced, tip, questionRef, help, onPhoto, onRetake, onSkip, onBoth, onOnlyOther, onChangePanel, onKeep, onUseSeen, onUnsure }: {
  vehicle: Vehicle; colour: Colour | null; panel: string; title: string; photos: Partial<Record<PhotoView, Shown>>;
  /** The other chosen panel that already has this same picture. */ shared: string | undefined; seenPanel: string | null; request: PhotoRequest | null; /** The photos don’t show this panel yet, so there is no price without another one. */ unpriced: boolean; tip: string; questionRef: RefObject<HTMLElement | null>; help: string;
  onPhoto: (input: HTMLInputElement, view: PhotoView) => void; onRetake: (view: PhotoView) => void; onSkip: () => void; onBoth: () => void; onOnlyOther: () => void;
  onChangePanel: () => void; onKeep: () => void; onUseSeen: (panel: string) => void; onUnsure: () => void;
}) {
  const held = PHOTO_VIEWS.filter(view => photos[view]), free = PHOTO_VIEWS.find(view => !photos[view]);
  const name = (key: string) => vehicleWording(vehicle, partLabel(key)).toLowerCase().replace(" · full width", "");
  const unsure = panel === UNSURE_PANEL;
  return <>
    <div className="chosen-panel">
      <ChosenPanel vehicle={vehicle} panel={panel} colour={colour}/>
      <div><strong>{!unsure && <span aria-hidden="true">✓ </span>}{title}</strong>{unsure && <p>A technician will work it out from your photos.</p>}<button type="button" className="car-link" onClick={onChangePanel}>{unsure ? "Choose the panel" : "Change panel"}</button></div>
    </div>

    {shared && <section ref={questionRef} tabIndex={-1} className="panel-question" role="alert">
      <h2>Are both panels damaged?</h2>
      <p>You already used this photo for the {shared}. If the damage is only on one of them, you don’t pay for both.</p>
      <button type="button" className="primary" onClick={onBoth}>Yes, both are damaged</button>
      <button type="button" className="secondary" onClick={onOnlyOther}>No, only the {shared}</button>
    </section>}

    {!shared && seenPanel && <section ref={questionRef} tabIndex={-1} className="panel-question" role="alert">
      <h2>Is this the {name(unsure ? seenPanel : panel)}?</h2>
      <p>{unsure ? "The" : `You chose the ${name(panel)}, but the`} photo looks like the {name(seenPanel)}. Left and right are from the driver’s seat.</p>
      {unsure ? <button type="button" className="primary" onClick={() => onUseSeen(seenPanel)}>Yes, it’s the {name(seenPanel)}</button> : <>
        <button type="button" className="primary" onClick={onKeep}>Yes, it’s the {name(panel)}</button>
        <button type="button" className="secondary" onClick={() => onUseSeen(seenPanel)}>No, it’s the {name(seenPanel)}</button></>}
      <button type="button" className="secondary" onClick={onUnsure}>I’m not sure, ask a technician</button>
    </section>}

    {!shared && !seenPanel && request && <section ref={questionRef} tabIndex={-1} className="panel-question" role="alert">
      <h2>{request.title}</h2>
      <p>{request.why} {request.how}</p>
      <PhotoButtons onPhoto={input => onPhoto(input, request.view)}/>
      <button type="button" className="car-link" onClick={onSkip}>Continue with the photo I have</button>
      {unpriced && <p>Without it we won’t guess a price. A technician will price this panel for you.</p>}
    </section>}

    {!held.length && <section className="panel-next" aria-labelledby="panel-next-title">
      <h2 id="panel-next-title">Take one clear photo</h2>
      <p>{tip} Make sure the damage is easy to see.</p>
      <PhotoButtons onPhoto={input => onPhoto(input, "wide")}/>
      <p className="scan-notice">Your photo is sent to Anthropic’s AI to find the damage. Leave number plates and people out if you can. <Link href="/privacy" target="_blank">Privacy</Link></p>
    </section>}
    <p className="cam-help" role="status">{help}</p>

    {held.length > 0 && <div className="panel-pair" data-single={held.length === 1 ? "yes" : undefined}>{held.map(view =>
      <CheckedPhoto key={view} view={view} photo={photos[view]!} asked={Boolean(request)} alone={held.length === 1} onRetake={() => onRetake(view)}/>)}</div>}
    {held.length > 0 && free && !request && !seenPanel && !shared && <label className="cam-file cam-library panel-extra">Add another photo of this panel (optional)
      <input type="file" accept="image/*" onChange={event => onPhoto(event.currentTarget, free)}/></label>}
  </>;
}
