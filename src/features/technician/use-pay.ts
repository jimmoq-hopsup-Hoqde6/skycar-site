"use client";
import { useCallback, useEffect, useState } from 'react';
import { readTechnicianPay, type TechnicianPay } from '@/domain/technician/pay.mjs';
import { api, money } from '@/features/care/journey/types';

export const dollars = (cents: number) => money(cents).replace(/\.00$/, '');
/** `account` is '' while it isn't known yet, and null on a page that shows nothing else of an account. "Jobs" works without the amounts, so a failure only says so. Another account's pay is never shown. */
export function usePay(account: string | null, revision = 0) {
  const [state, setState] = useState<{ account: string | null; pay: TechnicianPay | null; failed: boolean }>({ account: '', pay: null, failed: false });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (account === '') return;
    const controller = new AbortController();
    void api('/api/v1/technician/pay', { signal: controller.signal }).then(result => {
      if (!result.account || (account !== null && result.account !== account)) throw new Error('Account changed');
      const pay = readTechnicianPay(result.data);
      if (!controller.signal.aborted) setState({ account, pay, failed: false });
    }).catch(() => { if (!controller.signal.aborted) setState(current => ({ account, pay: current.account === account ? current.pay : null, failed: true })); });
    return () => controller.abort();
  }, [account, revision, again]);
  const mine = state.account === account && account !== '';
  return { pay: mine ? state.pay : null, failed: mine && state.failed, retry: useCallback(() => setAgain(value => value + 1), []) };
}
