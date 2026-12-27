import Link from "next/link";
import { useId } from "react";
import { INLINE, MARK_PATH, WORD_PATH, WORD_WIDTH } from "@/domain/brand/logo.mjs";
import "./skycar-logo.css";

/** Shared layout of the stacked logo, in lettering units: the mark sits centred above the word. */
export const STACK = { width: WORD_WIDTH, height: 51.5, markScale: 1.44, markX: (WORD_WIDTH - 40 * 1.44) / 2 - 0.5, markY: -1.5, wordY: 41.5 } as const;

/** The logo on one line, in polished steel. Light pages turn it dark with --logo-top and --logo-bottom. */
export function SkycarLogo({ className = "", stacked = false }: { className?: string; stacked?: boolean }) {
  const steel = useId();
  return stacked
    ? <svg className={className} viewBox={`0 0 ${STACK.width} ${STACK.height}`} fill="currentColor" aria-hidden="true" focusable="false">
      <path className="skycar-logo-mark" transform={`translate(${STACK.markX} ${STACK.markY}) scale(${STACK.markScale})`} d={MARK_PATH}/><path transform={`translate(0 ${STACK.wordY})`} d={WORD_PATH}/>
    </svg>
    : <svg className={`skycar-logo ${className}`.trim()} viewBox={`0 0 ${INLINE.width} ${INLINE.height}`} aria-hidden="true" focusable="false">
      <linearGradient id={steel} gradientUnits="userSpaceOnUse" x1="0" y1="1" x2="0" y2="17"><stop offset=".25" className="skycar-logo-top"/><stop offset="1" className="skycar-logo-bottom"/></linearGradient>
      <g fill={`url(#${steel})`}><path transform={`translate(0 ${INLINE.markY}) scale(${INLINE.markScale})`} d={MARK_PATH}/><path transform={`translate(${INLINE.wordX} ${INLINE.wordY})`} d={WORD_PATH}/></g>
    </svg>;
}

/** The logo at the top of a page, linking home. */
export function SkycarHome({ href = "/" }: { href?: string }) {
  return <Link className="skycar-home" href={href} aria-label="Skycar home"><SkycarLogo/></Link>;
}
