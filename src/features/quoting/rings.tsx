import type { Ring } from "@/domain/quoting/photo-scan";
import "./rings.css";

const percent = (share: number) => `${Math.min(94, Math.max(0, share * 100))}%`;

/** Rings drawn over a photo, never into it. Put it beside the photo in a box with the class "ringed". */
export function Rings({ marks, numbered = false }: { marks: readonly { ring: Ring; sure: boolean }[]; numbered?: boolean }) {
  return <>
    <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">{marks.map(({ ring, sure }, index) => <g key={index}>
      <ellipse className="ring-edge" {...ring}/><ellipse className="ring" data-sure={sure ? "yes" : "no"} {...ring}/>
    </g>)}</svg>
    {numbered && marks.length > 1 && marks.map(({ ring }, index) => <span key={index} className="ring-number" aria-hidden="true" style={{ left: percent(ring.cx - ring.rx), top: percent(ring.cy - ring.ry) }}>{index + 1}</span>)}
  </>;
}
