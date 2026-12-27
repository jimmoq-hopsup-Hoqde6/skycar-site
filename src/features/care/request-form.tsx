"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CareInput } from "@/domain/care/request";
import { readCareSubmission } from "@/domain/care/submission";
import { unreadableResponseIsUncertain } from "@/domain/care/submission-recovery";
import { checkCoverage, isPostcodeShape, normalisePostcode, type CoverageOutcome } from "@/domain/care/coverage";
import type { SupportContact } from "@/domain/care/support-contact";
import { rememberCheckedPostcode } from "./checked-postcode";
import { ApiError, garageApi, type Page, type Vehicle } from "@/features/garage/types";
import { MobileService } from "./mobile-service";
import { CoverageConfirmed, CoverageNotice, CoveragePostcodeError } from "./coverage-notice";
import { SavedTechnicianChoice } from "./saved-technicians";
import "./request-form.css";
import { useKeepChecking, useSlow } from "./keep-checking";
import { SignalNote } from "./signal-note";
import { SkycarHome } from "@/components/skycar-logo";

type AccessState = "ready" | "session" | "access" | "vehicle" | "conflict" | "error";
type Pending = { key: string; body: string };
type ValidationOutcome = "verified" | "failed" | "superseded";
type ValidationRun = {
  status: "pending" | ValidationOutcome;
  settled: Promise<ValidationOutcome>;
  settle: (outcome: ValidationOutcome) => void;
};

class SubmitError extends Error {
  constructor(public code: string, message: string, public status: number, public retryable: boolean) { super(message); }
}

function vehicleName(vehicle: Vehicle) {
  return `${vehicle.make} ${vehicle.model}${vehicle.registration ? ` · ${vehicle.registration}` : ""}`;
}

async function loadActiveVehicles(signal: AbortSignal) {
  const vehicles: Vehicle[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const result: Page<Vehicle> = await garageApi(`?archived=false&limit=50${cursor ? `&after=${encodeURIComponent(cursor)}` : ""}`, { signal });
    vehicles.push(...result.items.filter(vehicle => vehicle.archived_at === null));
    cursor = result.nextCursor;
    if (!cursor) return vehicles;
  }
  throw new ApiError("TEMPORARILY_UNAVAILABLE", "Too many vehicle pages were returned. Please try again.", {}, true);
}

async function submitCare(body: string, key: string) {
  let response: Response;
  try {
    response = await fetch("/api/v1/care/requests", {
      method: "POST", cache: "no-store", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body,
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new SubmitError("NETWORK_ERROR", "We could not confirm whether your request reached Skycar.", 0, true);
  }
  let envelope: Record<string, unknown>;
  try { envelope = await response.json(); }
  catch {
    throw new SubmitError(
      "INVALID_RESPONSE",
      "We could not confirm whether your request was saved.",
      response.status,
      unreadableResponseIsUncertain(response.status),
    );
  }
  if (!response.ok) {
    const error = envelope.error as Record<string, unknown> | undefined;
    const code = typeof error?.code === "string" ? error.code : "INTERNAL_ERROR";
    const message = typeof error?.message === "string" ? error.message : "We could not save your request.";
    const uncertain = error?.retryable === true || (response.status >= 500 && !["CARE_UNAVAILABLE", "POLICY_UNAVAILABLE", "COVERAGE_UNAVAILABLE"].includes(code));
    throw new SubmitError(code, message, response.status, uncertain);
  }
  try { return readCareSubmission(envelope.data); }
  catch { throw new SubmitError("INVALID_RESPONSE", "Skycar returned an unsupported receipt. Check My Jobs before submitting again.", response.status, true); }
}

function accessState(error: unknown): AccessState {
  if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return "session";
  if (error instanceof ApiError && ["FORBIDDEN", "NOT_FOUND"].includes(error.code)) return "access";
  return "error";
}

function createValidationRun(): ValidationRun {
  let settle!: (outcome: ValidationOutcome) => void;
  const settled = new Promise<ValidationOutcome>(resolve => { settle = resolve; });
  return { status: "pending", settled, settle };
}

function settleValidation(run: ValidationRun, outcome: ValidationOutcome) {
  if (run.status !== "pending") return;
  run.status = outcome;
  run.settle(outcome);
}

export function CareRequestForm({ supportContact = null }: { supportContact?: SupportContact | null }) {
  const router = useRouter();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState("");
  const [service, setService] = useState<CareInput["service"]>("repair");
  const [description, setDescription] = useState("");
  const [preferredWindow, setPreferredWindow] = useState<CareInput["preferred_window"]>("flexible");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [access, setAccess] = useState<AccessState>("ready");
  const [error, setError] = useState<SubmitError | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [postcode, setPostcode] = useState("");
  const [postcodeError, setPostcodeError] = useState(false);
  const [savedTechnician, setSavedTechnician] = useState("");
  const [checking, setChecking] = useState(false);
  const [coverage, setCoverage] = useState<Extract<CoverageOutcome, { kind: "out_of_area" | "unknown" }> | null>(null);
  const [areaStatus, setAreaStatus] = useState<"in_area" | null>(null);
  const checkingNow = useRef(false);
  const decided = useRef(new Set<string>());
  const latestArea = useRef({ service: "repair" as CareInput["service"], postcode: "" });
  const selectedVehicle = useRef("");
  // A car chosen on another page (?vehicle=). Used once, and only if this account owns it.
  const chosenVehicle = useRef<string | null>(null);
  const pending = useRef<Pending | null>(null);
  // The postcode that passed the area check for the attempt in `pending`; handed to the journey page on success.
  const attemptPostcode = useRef("");
  const controller = useRef<AbortController | null>(null);
  const accountEpoch = useRef(0);
  const validation = useRef<ValidationRun | null>(null);

  const selectVehicle = useCallback((id: string) => {
    selectedVehicle.current = id;
    setVehicleId(id);
  }, []);

  const clearAccountState = useCallback(() => {
    accountEpoch.current += 1;
    pending.current = null;
    setSaving(false);
    setVehicles([]);
    selectVehicle("");
    setService("repair");
    latestArea.current = { service: "repair", postcode: "" };
    setSavedTechnician("");
    setPostcode(""); setPostcodeError(false); setCoverage(null); setAreaStatus(null);
    checkingNow.current = false; setChecking(false);
    setDescription("");
    setPreferredWindow("flexible");
    setError(null);
    setUncertain(false);
  }, [selectVehicle]);

  const loadVehicles = useCallback(async () => {
    // Revalidate identity/ownership on focus even while a command is in flight or
    // uncertain. The pending key/body survives only when the selected vehicle is
    // still owned by the current session; an account/access change clears it and
    // increments accountEpoch so an old response cannot navigate the new session.
    controller.current?.abort();
    if (validation.current?.status === "pending") settleValidation(validation.current, "superseded");
    const validationRun = createValidationRun();
    validation.current = validationRun;
    const current = new AbortController(); controller.current = current;
    const previousVehicle = selectedVehicle.current;
    setLoading(true); setAccess("ready");
    try {
      const result = await loadActiveVehicles(current.signal);
      if (current.signal.aborted) return;
      const stillOwned = previousVehicle && result.some(vehicle => vehicle.id === previousVehicle);
      if (previousVehicle && !stillOwned) clearAccountState();
      setVehicles(result);
      const chosen = result.find(vehicle => vehicle.id === chosenVehicle.current);
      chosenVehicle.current = null;
      selectVehicle(stillOwned ? previousVehicle : ((chosen ?? result[0])?.id ?? ""));
      settleValidation(validationRun, "verified");
    } catch (caught) {
      if (current.signal.aborted) {
        settleValidation(validationRun, "superseded");
        return;
      }
      const nextAccess = accessState(caught);
      if (["session", "access"].includes(nextAccess)) clearAccountState();
      setAccess(nextAccess);
      settleValidation(validationRun, "failed");
    } finally { if (!current.signal.aborted) setLoading(false); }
  }, [clearAccountState, selectVehicle]);

  async function latestValidationAllows(epoch: number) {
    while (epoch === accountEpoch.current) {
      const current = validation.current;
      if (!current) return false;
      if (current.status === "pending") await current.settled;
      if (validation.current !== current || current.status === "superseded") continue;
      return current.status === "verified" && epoch === accountEpoch.current;
    }
    return false;
  }

  function retainUncertainAttempt(epoch: number, attempt: Pending) {
    if (epoch !== accountEpoch.current || pending.current !== attempt) return;
    setUncertain(true);
    setError(new SubmitError(
      "OWNERSHIP_REVALIDATION_REQUIRED",
      "We could not verify the signed-in account after this attempt. Check the same request after your Garage reloads.",
      0,
      true,
    ));
  }

  useEffect(() => {
    let active = true;
    chosenVehicle.current = new URLSearchParams(window.location.search).get("vehicle");
    const revalidate = () => { if (active) void loadVehicles(); };
    const revalidateVisible = () => { if (document.visibilityState === "visible") revalidate(); };
    queueMicrotask(revalidate);
    window.addEventListener("focus", revalidate);
    window.addEventListener("pageshow", revalidate);
    document.addEventListener("visibilitychange", revalidateVisible);
    return () => {
      active = false;
      window.removeEventListener("focus", revalidate);
      window.removeEventListener("pageshow", revalidate);
      document.removeEventListener("visibilitychange", revalidateVisible);
      controller.current?.abort();
    };
  }, [loadVehicles]);

  function changeService(next: CareInput["service"]) {
    setService(next);
    latestArea.current = { ...latestArea.current, service: next };
    setCoverage(null); setAreaStatus(null); setSavedTechnician("");
  }

  function changePostcode(value: string) {
    const next = value.replace(/[^0-9]/g, "").slice(0, 4);
    setPostcode(next);
    latestArea.current = { ...latestArea.current, postcode: next };
    setPostcodeError(false); setCoverage(null); setAreaStatus(null); setSavedTechnician("");
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    void startSubmit();
  }

  async function startSubmit() {
    if (saving || checkingNow.current || !vehicleId) return;
    if (!pending.current) {
      // A new request must pass the area check. A repeat of an already-sent request
      // (uncertain retry) never re-checks: it must resolve the earlier attempt as it was.
      const code = normalisePostcode(postcode);
      if (!isPostcodeShape(code)) { setPostcodeError(true); document.getElementById("care-postcode")?.focus(); return; }
      const areaKey = `${service}:${code}`;
      if (!decided.current.has(areaKey)) {
        const checkedEpoch = accountEpoch.current;
        checkingNow.current = true; setChecking(true); setCoverage(null); setError(null);
        const outcome = await checkCoverage({ service, postcode: code });
        if (checkedEpoch !== accountEpoch.current) return;
        checkingNow.current = false; setChecking(false);
        if (`${latestArea.current.service}:${latestArea.current.postcode}` !== areaKey) return;
        if (outcome.kind === "invalid_input") { setPostcodeError(true); return; }
        if (outcome.kind === "out_of_area" || outcome.kind === "unknown") { setCoverage(outcome); return; }
        decided.current.add(areaKey);
      }
      setAreaStatus("in_area");
      const input: CareInput = { vehicle_id: vehicleId, service, description: description.trim(), preferred_window: preferredWindow, postcode: code };
      pending.current = { key: crypto.randomUUID(), body: JSON.stringify(savedTechnician ? { ...input, saved_technician: savedTechnician } : input) };
      attemptPostcode.current = code;
    }
    const attempt = pending.current;
    const epoch = accountEpoch.current;
    setSaving(true); setError(null);
    try {
      const result = await submitCare(attempt.body, attempt.key);
      if (!(await latestValidationAllows(epoch))) {
        retainUncertainAttempt(epoch, attempt);
        return;
      }
      pending.current = null; setUncertain(false);
      rememberCheckedPostcode(result.request.id, attemptPostcode.current);
      router.push(`/care/requests/${encodeURIComponent(result.request.id)}`);
    } catch (caught) {
      if (!(await latestValidationAllows(epoch))) {
        retainUncertainAttempt(epoch, attempt);
        return;
      }
      const next = caught instanceof SubmitError ? caught : new SubmitError("INTERNAL_ERROR", "We could not save your request.", 0, true);
      if (!next.retryable) pending.current = null;
      setUncertain(next.retryable && !!pending.current);
      if ([401, 403].includes(next.status)) {
        clearAccountState();
        setAccess(next.status === 401 ? "session" : "access");
        return;
      }
      if (next.status === 404) { clearAccountState(); setAccess("vehicle"); return; }
      if (next.status === 409) setAccess("conflict");
      setError(next);
    } finally {
      // Account revalidation may have replaced this submission with a fresh
      // session. A stale completion must not lock or unlock the new form.
      if (epoch === accountEpoch.current) setSaving(false);
    }
  }

  useKeepChecking(uncertain, startSubmit);
  const slow = useSlow(saving);
  const disabled = saving || uncertain || checking;
  return <main className="care-entry-shell" aria-busy={loading || saving}>
    <nav className="care-entry-nav" aria-label="Main navigation"><SkycarHome/><div><Link href="/garage">Garage</Link><Link href="/garage/jobs">My Jobs</Link><span aria-current="page">Request care</span></div></nav>
    <header className="care-entry-header"><p className="eyebrow">REPAIR &amp; CLEANING</p><h1>What does your car need?</h1><p>Tell us about the job. Technicians near you send their prices, and you choose.</p></header>

    {loading && <section className="care-entry-state" role="status"><div className="care-entry-icon" aria-hidden="true">…</div><h2>Loading your Garage</h2><p>Checking the active vehicles connected to your account.</p></section>}
    {!loading && access === "session" && <section className="care-entry-state" role="alert"><div className="care-entry-icon" aria-hidden="true">↗</div><h2>Sign in to request care</h2><p>Your vehicles and requests are private. Sign in to Skycar, then try again.</p><Link className="care-entry-button" href="/auth/sign-in?next=%2Fcare%2Frequest%2Fgarage">Sign in</Link></section>}
    {!loading && access === "access" && <section className="care-entry-state" role="alert"><div className="care-entry-icon" aria-hidden="true">!</div><h2>Your Garage is unavailable</h2><p>Check the signed-in account before choosing a vehicle.</p><button type="button" onClick={() => void loadVehicles()}>Try again</button></section>}
    {!loading && access === "vehicle" && <section className="care-entry-state" role="alert"><div className="care-entry-icon" aria-hidden="true">↻</div><h2>Choose an active vehicle again</h2><p>The selected vehicle is no longer available for a new request. Nothing was submitted.</p><button type="button" onClick={() => void loadVehicles()}>Reload active vehicles</button></section>}
    {!loading && access === "conflict" && <section className="care-entry-state" role="alert"><div className="care-entry-icon" aria-hidden="true">!</div><h2>Check My Jobs before trying again</h2><p>You may have already sent this request, so we haven’t sent it again.</p><Link className="care-entry-button" href="/garage/jobs">Open My Jobs</Link></section>}
    {!loading && access === "error" && <section className="care-entry-state" role="alert"><div className="care-entry-icon" aria-hidden="true">…</div><h2>We couldn’t load your vehicles</h2><p>Check your connection and try again. Nothing has been submitted.</p><button type="button" onClick={() => void loadVehicles()}>Try again</button></section>}
    {!loading && access === "ready" && !vehicles.length && <section className="care-entry-state"><div className="care-entry-icon" aria-hidden="true">+</div><h2>Add a vehicle first</h2><p>Add your car to your Garage once, then come back here.</p><Link className="care-entry-button" href="/garage">Add a vehicle in Garage</Link></section>}

    {!loading && access === "ready" && !!vehicles.length && <form className="care-entry-form" onSubmit={submit}>
      <fieldset disabled={disabled}><legend>1. Choose a service</legend><div className="service-options">
        <label><input type="radio" name="service" value="repair" checked={service === "repair"} onChange={() => changeService("repair")} /><span><strong>Fix scratches or dents</strong><small>Bumpers, doors, guards and more</small></span></label>
        <label><input type="radio" name="service" value="cleaning" checked={service === "cleaning"} onChange={() => changeService("cleaning")} /><span><strong>Detail or clean my car</strong><small>Inside, outside or both</small></span></label>
      </div></fieldset>
      <fieldset disabled={disabled}><legend>2. Choose your car</legend><label className="care-field" htmlFor="care-vehicle">Active Garage vehicle<select id="care-vehicle" required value={vehicleId} onChange={event => selectVehicle(event.target.value)}>{vehicles.map(vehicle => <option value={vehicle.id} key={vehicle.id}>{vehicleName(vehicle)}</option>)}</select></label><p className="care-help">Archived cars aren’t shown.</p></fieldset>
      <fieldset disabled={disabled}><legend>3. Tell us what you need</legend><label className="care-field" htmlFor="care-description">Describe the damage or cleaning work<textarea id="care-description" required minLength={10} maxLength={2000} rows={6} value={description} onChange={event => setDescription(event.target.value)} placeholder={service === "repair" ? "Example: Scratch on the left rear door and a small dent near the handle." : "Example: Full interior detail with attention to the rear seats."} /></label><span className="care-count">{[...description].length} / 2000</span></fieldset>
      <fieldset disabled={disabled}><legend>4. Preferred timing</legend><label className="care-field" htmlFor="care-window">When would you prefer the work?<select id="care-window" value={preferredWindow} onChange={event => setPreferredWindow(event.target.value as CareInput["preferred_window"])}><option value="one_to_two_business_days">Within 1–2 business days</option><option value="seven_to_fourteen_days">Within 7–14 days</option><option value="flexible">I’m flexible</option></select></label><p className="care-help">This helps technicians offer a time that suits you. It doesn’t book one yet.</p></fieldset>
      <fieldset disabled={disabled}><legend>5. Where will we come?</legend><div className="care-field coverage-field"><label htmlFor="care-postcode">Where will the work happen? Postcode</label><input id="care-postcode" name="postcode" inputMode="numeric" autoComplete="postal-code" maxLength={4} placeholder="4-digit postcode" value={postcode} onChange={event => changePostcode(event.target.value)} aria-invalid={postcodeError} aria-describedby={postcodeError ? "care-postcode-error" : "care-postcode-help"} /></div>{postcodeError ? <CoveragePostcodeError id="care-postcode-error" /> : <p className="care-help" id="care-postcode-help">We use it to check that we cover your area.</p>}<MobileService service={service} /></fieldset>
      <fieldset className="care-saved-technician" disabled={disabled}><SavedTechnicianChoice service={service} postcode={normalisePostcode(postcode)} value={savedTechnician} onChange={setSavedTechnician} /></fieldset>
      {areaStatus === "in_area" && <CoverageConfirmed postcode={normalisePostcode(postcode)} />}
      {coverage && <CoverageNotice outcome={coverage} contact={supportContact} busy={checking} onRetry={() => void startSubmit()} onChangePostcode={() => document.getElementById("care-postcode")?.focus()} />}
      {uncertain ? <SignalNote title="Still sending your request">We haven’t had an answer yet. Keep this page open and we’ll keep trying by ourselves. Nothing is sent twice.</SignalNote> : slow && <SignalNote title="Still sending your request">Your connection is slow. Please keep this page open. We’ll open your booking as soon as it’s in.</SignalNote>}
      {error && !uncertain && <div className="care-entry-warning" role="alert"><strong>Request not submitted</strong><p>{error.message}</p>{error.status === 404 && <button type="button" onClick={() => void loadVehicles()}>Reload active vehicles</button>}</div>}
      <div className="care-entry-actions"><button className="care-entry-button" type="submit" disabled={saving || checking}>{checking ? "Checking your area…" : saving ? "Sending…" : uncertain ? "Try now" : "Submit for review"}</button><Link href="/garage">Back to Garage</Link></div>
      <p className="care-entry-boundary">This sends your request. Nothing is booked or paid until you choose a quote.<br /><Link href="/auth/sign-out">Sign out on this device</Link></p>
    </form>}
  </main>;
}
