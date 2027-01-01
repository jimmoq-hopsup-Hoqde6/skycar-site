export type AppIconName = "home" | "garage" | "care" | "jobs" | "arrow" | "shield" | "plus" | "check" | "scratch" | "dent" | "polish" | "brush" | "star" | "person" | "clock" | "lock" | "gift" | "calendar" | "payouts";
const paths: Record<AppIconName, React.ReactNode> = {
  home: <><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"/></>,
  garage: <><path d="M3 21V8l9-5 9 5v13M7 21v-9h10v9M7 16h10M7 19h10"/></>,
  care: <><path d="m8 4 2 6 6 2-6 2-2 6-2-6-4-2 4-2 2-6ZM18 2l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3Z"/></>,
  jobs: <><rect x="5" y="4" width="14" height="17" rx="3"/><path d="M9 4V2h6v2M9 10h6M9 14h6M9 18h3"/></>,
  arrow: <><path d="M5 12h14m-5-5 5 5-5 5"/></>,
  shield: <><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z"/><path d="m8 12 3 3 5-6"/></>,
  plus: <><path d="M12 5v14M5 12h14"/></>,
  calendar: <><rect x="3.500" y="5" width="17" height="16" rx="3"/><path d="M8 2.500V7M16 2.500V7M3.500 10.500h17M8 15h.010M12 15h.010M16 15h.010"/></>,
  payouts: <><rect x="2.500" y="6" width="19" height="13" rx="3"/><circle cx="12" cy="12.500" r="2.500"/><path d="M6 12.500h.010M18 12.500h.010"/></>,
  // A line across a panel, a pushed-in panel, and a polishing pad with a shine.
  scratch: <><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m7 14 4-5 1.500 4L17 9"/></>,
  dent: <><path d="M3 7h5c1.500 0 1.500 5 4 5s2.500-5 4-5h5M3 17h18"/><path d="M12 2v5m-2-2 2 2 2-2"/></>,
  polish: <><circle cx="10" cy="14" r="7"/><path d="M6.500 14A3.500 3.500 0 0 1 10 10.500M19 2l.9 2.600 2.600.9-2.600.9L19 9l-.9-2.600-2.600-.9 2.600-.9Z"/></>,
  brush: <><path d="M14 13 20.500 4.500a1.400 1.400 0 0 0-2-2L10 9"/><path d="M10 9c-3 0-4 2-4.500 4.500C5.200 16 4 17.500 2.500 18.500 7 21.500 13.500 20 14 13c-1-2-2-3.500-4-4Z"/></>,
  star: <><path d="m12 3.500 2.600 5.400 5.900.8-4.300 4.100 1.100 5.900L12 16.800l-5.300 2.900 1.100-5.900L3.500 9.700l5.900-.8Z"/></>,
  person: <><circle cx="12" cy="8" r="4"/><path d="M4.500 20.500c.8-4 3.700-6 7.500-6s6.700 2 7.500 6"/></>,
  clock: <><circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3.500 2"/></>,
  lock: <><rect x="5.500" y="11" width="13" height="9" rx="2"/><path d="M8.500 11V8a3.500 3.500 0 0 1 7 0v3"/></>,
  gift: <><rect x="4" y="11" width="16" height="9.500" rx="1.500"/><path d="M3 7.500h18V11H3ZM12 7.500v13M12 7.500C9 7.500 7 6.500 7 5s2.500-2 5 2.500C14.500 3 17 3.500 17 5s-2 2.500-5 2.500"/></>,
  check: <><path d="m5 12 4 4L19 6"/></>,
};
export function AppIcon({ name, className }: { name: AppIconName; className?: string }) {
  return <svg className={className} width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
