// The limits on AI photo checks that all of the app's servers share. Each check costs about 1.3 US cents.
import { createHmac } from "node:crypto";
import { isIPv6 } from "node:net";

/** Phones on one mobile network or a family's wifi can share an address, so this leaves room for several cars. */
export const VISITOR_DAILY_CHECKS = 60;
/** All visitors together: at most about US$6.50 in any 24 hours. */
export const TOTAL_DAILY_CHECKS = 500;

export type LimitAnswer = "ok" | "visitor_reached" | "total_reached";
export type TakeCheck = (address: string) => Promise<LimitAnswer>;
/** What is counted: its database function, a label that keeps its visitors apart from other counts, and its daily limits. */
export type SharedCount = { rpc: string; label: string; perVisitor: number; total: number };
const PHOTO_CHECKS: SharedCount = { rpc: "photo_check_take", label: "photo-check", perVisitor: VISITOR_DAILY_CHECKS, total: TOTAL_DAILY_CHECKS };
type Db = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

/** One home or phone holds a whole /64 block of IPv6 addresses, so the block counts as one visitor. */
export function visitorOf(address: string): string {
  if (!isIPv6(address) || address.includes(".")) return address;
  const [head, tail] = address.toLowerCase().split("::");
  const start = head ? head.split(":") : [], end = tail ? tail.split(":") : [];
  const groups = tail === undefined ? start : [...start, ...Array(8 - start.length - end.length).fill("0"), ...end];
  return groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, "")).join(":");
}

/** Throws when the count can't be kept: the caller then skips the check instead of spending without a limit. */
export function createSharedLimit({ db, secret, count = PHOTO_CHECKS }: { db: () => Db; secret: () => string; count?: SharedCount }): TakeCheck {
  return async address => {
    const visitor = createHmac("sha256", secret()).update(`${count.label}:${visitorOf(address)}`).digest("hex");
    const { data, error } = await db().rpc(count.rpc, { p_visitor: visitor, p_per_visitor: count.perVisitor, p_total: count.total });
    if (error || (data !== "ok" && data !== "visitor_reached" && data !== "total_reached")) throw new Error(`${count.label} limit unavailable`);
    return data;
  };
}
