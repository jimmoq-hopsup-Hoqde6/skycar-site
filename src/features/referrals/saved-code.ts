import { cleanCode, REFERRAL_CODE } from '@/domain/care/credit.mjs';

// The code from a friend's link, kept in this browser until the booking is ready to pay. It isn't private.
const KEY = 'skycar-friend-code';
export function saveFriendCode(code: string) { try { localStorage.setItem(KEY, code); } catch { /* they can type it instead */ } }
export function savedFriendCode() {
  try { const code = cleanCode(localStorage.getItem(KEY)); return REFERRAL_CODE.test(code) ? code : ''; } catch { return ''; }
}
export function forgetFriendCode() { try { localStorage.removeItem(KEY); } catch { /* nothing saved */ } }
