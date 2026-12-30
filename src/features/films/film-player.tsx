"use client";
import { useState } from "react";

/** Nothing of the film is downloaded until it is played. */
export function FilmPlayer() {
  const [failed, setFailed] = useState(false);
  return <>
    <video className="film-player" src="/how-it-works/video" poster="/images/how-it-works-poster.webp" controls playsInline preload="none" aria-label="How Skycar works, 50 seconds" onError={() => setFailed(true)} onPlaying={() => setFailed(false)}/>
    {failed && <p className="film-problem" role="alert">The video didn’t load. Please check your signal, then open this page again.</p>}
  </>;
}
