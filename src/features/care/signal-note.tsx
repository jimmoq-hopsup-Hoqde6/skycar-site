import type { ReactNode } from 'react';
import './your-request.css';

/** One calm box for a slow or lost answer, the same on every step. */
export function SignalNote({ title, children }: { title: string; children: ReactNode }) {
  return <div className="signal-note" role="status"><strong>{title}</strong><p>{children}</p></div>;
}
