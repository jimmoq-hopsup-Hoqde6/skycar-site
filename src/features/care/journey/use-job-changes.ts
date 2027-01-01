"use client";
// Keeps an open booking or job page up to date while the other person can change it at any moment.
import { useEffect, type RefObject } from 'react';
import { api, JourneyApiError } from './types';

const REFRESH_MS = 15000;
type Seen = { state?: string; job?: { state?: string }; cancel_together?: { offer?: { id: string; status: string } | null } | null; payer?: { status: string; opened: boolean } | null };
/** What can change while the page is open: where the job is, the latest question about cancelling, and whether someone else has paid. */
export function jobSignature(data: Seen | null | undefined) {
  const offer = data?.cancel_together?.offer;
  return [data?.state ?? data?.job?.state, offer?.id, offer?.status, data?.payer?.status, data?.payer?.opened].join(':');
}

/** Calls `onChanged` when the job no longer matches `signature`, or can't be opened any more. */
export function useJobChanges({ url, account, watching, signature, busy, onChanged }: { url: string; account: string; watching: boolean; signature: string; busy: RefObject<boolean>; onChanged: () => void }) {
  useEffect(() => {
    if (!watching || !account) return;
    let over = false;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || busy.current) return;
      api(url).then(result => { if (!over && !busy.current && result.account === account && jobSignature(result.data) !== signature) onChanged(); })
        .catch(error => { if (!over && !busy.current && error instanceof JourneyApiError && error.status === 404) onChanged(); });
    }, REFRESH_MS);
    return () => { over = true; window.clearInterval(timer); };
  }, [url, account, watching, signature, busy, onChanged]);
}
