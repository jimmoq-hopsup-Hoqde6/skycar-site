"use client";

// Replaces the whole page when the layout itself fails, so it can't rely on the app's styles.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <html lang="en"><body style={{ background: "#0a1420", color: "#f1f5f6", fontFamily: "system-ui, sans-serif", padding: 32 }}>
    <h1>Skycar didn’t load.</h1>
    <p>Please try again. If you were paying, check your bookings first.</p>
    <button type="button" onClick={reset}>Try again</button>
  </body></html>;
}
