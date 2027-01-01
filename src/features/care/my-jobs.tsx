"use client";

import { REFERRAL_POINTS } from "@/domain/care/credit.mjs";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CareRequestSummary } from "@/domain/care/list";
import { careJobGroup, careJobLink, careJobSummary, readCareJobsPage, type CareJobsPage } from "@/domain/care/my-jobs";
import { connectedCareStage } from "@/domain/care/presentation";
import { garageApi, type Vehicle } from "@/features/garage/types";
import "./my-jobs.css";
import { YourRequest } from "@/features/care/your-request";
import { GuestBookings, type AddedBooking } from "@/features/garage/guest-bookings";
import { SkycarHome } from "@/components/skycar-logo";
import { GoalsCard } from "@/features/goals/goals";
import { date as displayDate } from "@/domain/care/when.mjs";

class JobsError extends Error {
  constructor(public status: number, public retryable = false) { super("Jobs request failed"); }
}

type VehiclePage = { items: Vehicle[]; nextCursor: string | null };
const groups = [["you", "Needs you"], ["progress", "In progress"], ["finished", "Finished"]] as const;
// The groups cover the whole list, so ask for as many jobs as one answer can hold.
const PAGE = 50;
type AccessState = "ready" | "session" | "role" | "access" | "error";

type Job = CareRequestSummary & { vehicle?: string };
/** A booking sent without an account, in the shape of the account's own jobs. */
const guestJob = ({ id, vehicle, vehicle_id, service, created_at, new_messages, ...state }: AddedBooking) => ({
  id, vehicle, vehicle_id: vehicle_id ?? "", vehicle_archived: false, service, created_at, updated_at: created_at, new_messages,
  quote_state: "in_review", assignment_state: "none", fulfilment_state: null, money_state: null, customer_stage: "request_received",
  next_action: "review_request", responsible_role: "operations", next_update_at: null, is_overdue: false,
  journey_state: state.journey_state, completion_review_state: state.completion_review_state, payment_due: state.payment_due,
}) as Job;

function vehicleName(vehicle: Vehicle) {
  return `${vehicle.make} ${vehicle.model}${vehicle.registration ? ` · ${vehicle.registration}` : ""}`;
}

export async function fetchJobs(vehicleId: string, cursor: string | null, signal: AbortSignal, limit = 10): Promise<CareJobsPage> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (vehicleId) query.set("vehicle_id", vehicleId);
  if (cursor) query.set("cursor", cursor);
  let response: Response;
  try {
    response = await fetch(`/api/v1/care/requests?${query}`, {
      cache: "no-store", credentials: "same-origin", signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new JobsError(0, true);
  }
  if (!response.ok) throw new JobsError(response.status, response.status >= 500);
  try {
    const body = await response.json();
    return readCareJobsPage(body.data);
  } catch {
    throw new JobsError(0, true);
  }
}

export async function fetchVehicleSet(archived: boolean, signal: AbortSignal) {
  const vehicles: Vehicle[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const result: VehiclePage = await garageApi(`?archived=${archived}&limit=50${cursor ? `&after=${encodeURIComponent(cursor)}` : ""}`, { signal });
    vehicles.push(...result.items);
    cursor = result.nextCursor;
    if (!cursor) return vehicles;
  }
  throw new JobsError(0, true);
}

function privateAccessLost(error: unknown) {
  if (error instanceof JobsError) return [400, 401, 403, 404].includes(error.status);
  return error instanceof Error && "code" in error && ["UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND"].includes(String(error.code));
}

function errorState(error: unknown): AccessState {
  const status = error instanceof JobsError ? error.status : 0;
  if (status === 401 || (error instanceof Error && "code" in error && error.code === "UNAUTHENTICATED")) return "session";
  // The list belongs to customer accounts: a technician or staff login is refused.
  if (status === 403) return "role";
  if ([400, 404].includes(status) || (error instanceof Error && "code" in error && ["FORBIDDEN", "NOT_FOUND"].includes(String(error.code)))) return "access";
  return "error";
}

export function MyJobs({ invite = false }: { invite?: boolean }) {
  const [items, setItems] = useState<CareRequestSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [access, setAccess] = useState<AccessState>("ready");
  const [message, setMessage] = useState("");
  const [checked, setChecked] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [sentHere, setSentHere] = useState(false);
  // Booked without signing in, and now in this account.
  const [guests, setGuests] = useState<AddedBooking[]>([]);
  const controller = useRef<AbortController | null>(null);

  const clearPrivateState = useCallback(() => {
    setItems([]); setGuests([]); setNextCursor(null); setVehicles([]); setChecked(null); setStale(false);
  }, []);

  const load = useCallback(async ({ cursor = null, discard = false, revalidate = false }: { cursor?: string | null; discard?: boolean; revalidate?: boolean } = {}) => {
    controller.current?.abort();
    const current = new AbortController(); controller.current = current;
    if (discard) clearPrivateState();
    cursor ? setLoadingMore(true) : setLoading(true);
    setMessage(""); setAccess("ready");
    try {
      // Ordinary filtering discards the old list but retains the selected ID.
      // Session revalidation also resets the filter and refetches ownership.
      const effectiveVehicleId = revalidate ? "" : vehicleId;
      const jobsPromise = fetchJobs(effectiveVehicleId, cursor, current.signal, PAGE);
      const vehiclesPromise = cursor || (!discard && vehicles.length) ? Promise.resolve(vehicles) : Promise.all([
        fetchVehicleSet(false, current.signal), fetchVehicleSet(true, current.signal),
      ]).then(([active, archived]) => [...active, ...archived]);
      const [jobs, ownedVehicles] = await Promise.all([jobsPromise, vehiclesPromise]);
      if (current.signal.aborted) return;
      setVehicles(ownedVehicles);
      if (revalidate && vehicleId) setVehicleId("");
      setItems(previous => cursor ? [...new Map([...previous, ...jobs.items].map(item => [item.id, item])).values()] : jobs.items);
      setNextCursor(jobs.next_cursor); setChecked(jobs.evaluated_at); setStale(false);
    } catch (error) {
      if (current.signal.aborted) return;
      const state = errorState(error); setAccess(state);
      if (privateAccessLost(error)) { clearPrivateState(); setVehicleId(""); }
      else if (!discard && items.length) {
        setStale(true); setMessage("We couldn’t check the latest requests. The list below is from your last successful check.");
      } else setMessage("Please check your connection and try again.");
    } finally {
      if (!current.signal.aborted) { setLoading(false); setLoadingMore(false); }
    }
  }, [clearPrivateState, items.length, vehicleId, vehicles]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void load({ discard: true }); });
    return () => { active = false; controller.current?.abort(); };
    // The initial request is deliberately tied only to the selected vehicle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicleId]);

  useEffect(() => {
    const revalidateSession = () => { if (document.visibilityState === "visible") void load({ discard: true, revalidate: true }); };
    window.addEventListener("focus", revalidateSession);
    window.addEventListener("pageshow", revalidateSession);
    document.addEventListener("visibilitychange", revalidateSession);
    return () => { window.removeEventListener("focus", revalidateSession); window.removeEventListener("pageshow", revalidateSession); document.removeEventListener("visibilitychange", revalidateSession); };
  }, [load]);

  const vehicleMap = new Map(vehicles.map(vehicle => [vehicle.id, vehicle]));
  const filteredVehicle = vehicleId ? vehicleMap.get(vehicleId) : null;
  const jobs = [...items, ...guests.filter(item => !vehicleId || item.vehicle_id === vehicleId).map(guestJob)].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const card = (item: Job) => {
    const summary = careJobSummary(item); const vehicle = vehicleMap.get(item.vehicle_id); const group = careJobGroup(item);
    const nextUpdate = !item.journey_state && !connectedCareStage(item) && !item.is_overdue ? item.next_update_at : null;
    return <article className={`job-card job-${summary.tone} job-group-${group}`} key={item.id}>
      <div className="job-card-top"><h3>{vehicle ? vehicleName(vehicle) : item.vehicle ?? "Your vehicle"}</h3><span className="job-status">{summary.status}</span></div>
      {group !== "finished" && <p>{summary.detail}</p>}
      {item.new_messages && <Link className="job-message" href={`/care/journey/${encodeURIComponent(item.id)}#messages`}>New message from a technician</Link>}
      <p className="job-sent">{item.service === "repair" ? "Repair" : "Cleaning"} · {nextUpdate ? `next update ${displayDate(nextUpdate)}` : `sent ${displayDate(item.created_at)}`}{item.vehicle_archived && <> · <span>Archived car</span></>}</p>
      <Link className="job-detail-link" href={`/care/journey/${encodeURIComponent(item.id)}`}>{careJobLink(item)} <span aria-hidden="true">→</span></Link>
    </article>;
  };
  return <main className="jobs-shell" aria-busy={loading || loadingMore}>
    <nav className="jobs-nav" aria-label="Main navigation">
      <SkycarHome/>
      <div><Link href="/garage">Garage</Link><Link href="/care/request/garage">Request care</Link><span aria-current="page">My Jobs</span></div>
    </nav>
    <header className="jobs-header"><h1>My Jobs</h1><Link href="/care/technicians">Your saved technicians</Link></header>

    {/* Requests sent from this phone without an account belong here too, signed in or not. */}
    <YourRequest listed={jobs.map(item => item.id)} hold={loading && access === "ready" && !items.length} onShown={setSentHere}/>
    {checked && access === "ready" && <GuestBookings onLoaded={setGuests} onAdded={() => void load()}/>}
    <section className="jobs-controls" aria-label="Request controls">
      <label className="sr-only" htmlFor="vehicle-filter">Vehicle</label>
      <select id="vehicle-filter" value={vehicleId} disabled={loading || access === "session"} onChange={event => setVehicleId(event.target.value)}>
        <option value="">All vehicles</option>
        {vehicles.map(vehicle => <option key={vehicle.id} value={vehicle.id}>{vehicleName(vehicle)}{vehicle.archived_at ? " (Archived)" : ""}</option>)}
      </select>
      <button type="button" disabled={loading || loadingMore} onClick={() => void load()}>{loading ? "Refreshing…" : "Refresh"}</button>
    </section>

    {filteredVehicle?.archived_at && <p className="jobs-archive-note" role="status">Showing saved history for archived vehicle: {vehicleName(filteredVehicle)}. New requests need an active vehicle.</p>}
    {stale && <div className="jobs-warning" role="alert"><strong>Last checked information{checked && `: ${displayDate(checked)}`}</strong><p>{message}</p><button type="button" onClick={() => void load()}>Try again</button></div>}
    {access === "session" && <section className="jobs-empty" role="alert"><div className="jobs-empty-icon" aria-hidden="true">↗</div><h2>{sentHere ? "Have an account?" : "Sign in to see My Jobs"}</h2><p>{sentHere ? "Sign in to see the jobs saved in it." : "Your requests are private. Sign in to Skycar, then try again."}</p><Link className="jobs-link-button" href="/auth/sign-in?next=%2Fgarage%2Fjobs">Sign in</Link></section>}
    {access === "access" && <section className="jobs-empty" role="alert"><div className="jobs-empty-icon" aria-hidden="true">!</div><h2>We couldn’t show those jobs</h2><p>The car you picked may no longer be in your Garage. Your jobs are still saved.</p><button type="button" onClick={() => { setVehicleId(""); void load({ discard: true }); }}>Show all my jobs</button></section>}
    {access === "role" && <section className="jobs-empty" role="alert"><div className="jobs-empty-icon" aria-hidden="true">!</div><h2>You’re signed in as a technician or staff member</h2><p>My Jobs shows what you booked as a customer. {sentHere ? "The request sent from this device is above. Sign in with your customer account to see the rest." : "Sign in with your customer account, or sign out if you booked without one."}</p><div className="jobs-choices"><Link className="jobs-link-button" href="/auth/sign-in?next=%2Fgarage%2Fjobs">Sign in as a customer</Link><Link className="jobs-link-button jobs-link-outline" href="/auth/sign-out">Sign out</Link></div><p className="jobs-work-link"><Link href="/technician/jobs">Technicians: open My work</Link></p></section>}
    {access === "error" && !items.length && !loading && <section className="jobs-empty" role="alert"><div className="jobs-empty-icon" aria-hidden="true">…</div><h2>We couldn’t load My Jobs</h2><p>{message}</p><button type="button" className="jobs-link-outline" onClick={() => void load({ discard: true })}>Try again</button></section>}
    {loading && !items.length && access === "ready" && <div className="jobs-loading" role="status"><span>Loading your requests…</span><div /><div /></div>}
    {!loading && access === "ready" && !jobs.length && !(sentHere && !vehicleId) && <section className="jobs-empty"><div className="jobs-empty-icon" aria-hidden="true">+</div><h2>{vehicleId ? "No requests for this vehicle" : "No requests yet"}</h2><p>{vehicleId ? "Choose All vehicles to see other saved requests." : "Repair and cleaning requests you submit will appear here."}</p><Link className="jobs-link-button" href="/care/request/garage">Start a repair or cleaning request</Link></section>}

    {groups.map(([group, title]) => {
      const inGroup = jobs.filter(item => careJobGroup(item) === group);
      if (!inGroup.length) return null;
      const list = <div className="jobs-list">{inGroup.map(card)}</div>;
      const heading = <h2 id={`jobs-${group}`}>{title} <span className="jobs-count">{inGroup.length}</span></h2>;
      // Old jobs stay folded away while there is something newer to look at.
      return group === "finished" && inGroup.length < jobs.length
        ? <details className="jobs-group" key={group}><summary>{heading}</summary>{list}</details>
        : <section className="jobs-group" key={group} aria-labelledby={`jobs-${group}`}>{heading}{list}</section>;
    })}
    {checked && access === "ready" && !loading && <GoalsCard side="customer"/>}
    {invite && access === "ready" && !loading && <p className="jobs-boundary"><Link href="/garage/invite">Invite a friend and get {REFERRAL_POINTS} points</Link></p>}
    {nextCursor && access === "ready" && <button className="jobs-load-more" type="button" disabled={loadingMore} onClick={() => void load({ cursor: nextCursor })}>{loadingMore ? "Loading more…" : "Load more requests"}</button>}
    <p className="jobs-boundary"><Link href="/auth/sign-out">Sign out on this device</Link></p>
  </main>;
}
