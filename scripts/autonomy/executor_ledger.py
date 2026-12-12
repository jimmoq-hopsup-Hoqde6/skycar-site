"""Append-only commit history plus atomic fast-forward ref updates. No lease expiry.

Uses a Git notes namespace, not a branch: no app/source tree or deployment branch.
Initialization is a separate protected operator action; missing history never resets.
"""
from copy import deepcopy
from datetime import datetime, timezone
import json
from decimal import Decimal, InvalidOperation
import re
from executor_github import GitHubError, PREFIX
from bounded_coding_pilot import MAX_CENTS, PilotError

REF = "notes/skycar-executor-ledger-v1"
# A released reservation keeps its record and its budget; this bounds how many
# owner-accepted attempts (original plus explicit supersessions) may ever exist.
MAX_OWNER_ATTEMPTS = 3
RELEASE_FIELDS = {'released_by_run_id', 'failed_run_conclusion', 'observed_spend_cents',
                  'limit_cents', 'verified_at_utc', 'session_id', 'session_absent_confirmed'}


def validate_owner_marker(marker):
    keys = {'decision_id', 'attestation_sha256'}
    if type(marker) is dict and 'supersedes_run_id' in marker:
        keys = keys | {'supersedes_run_id'}
    if (type(marker) is not dict or set(marker) != keys
            or marker['decision_id'] not in ('D-009', 'D-010', 'D-011')
            or marker['decision_id'] in ('D-010', 'D-011') and 'supersedes_run_id' in marker
            or not isinstance(marker['attestation_sha256'], str)
            or not re.fullmatch(r'[a-f0-9]{64}', marker['attestation_sha256'])
            or 'supersedes_run_id' in marker and (not isinstance(marker['supersedes_run_id'], str)
                or not re.fullmatch(r'[1-9][0-9]*', marker['supersedes_run_id']))):
        raise PilotError('Invalid durable owner acceptance')


RECONCILIATION_FIELDS = {
    'recovery_manifest_sha256', 'owner_reconciliation_sha256', 'provider_session_listed',
    'reservation_month_window', 'reservation_month_observed_spend_usd',
    'reservation_month_observed_at_utc', 'pre_run_baseline_cents',
    'added_cost_upper_bound_exclusive_usd', 'accepted_added_cost_below_usd', 'zero_cost_proven'}


def _decimal(value):
    try:
        number = Decimal(value) if isinstance(value, str) else None
    except InvalidOperation:
        number = None
    if number is None or not number.is_finite():
        raise PilotError('Invalid reconciled reservation evidence')
    return number


def validate_release(entry):
    release = entry.get('release')
    if type(release) is dict and release.get('kind') == 'reviewed_pre_session_failure':
        fields = {'kind', 'released_by_run_id', 'failed_run_conclusion', 'observed_spend_cents',
                  'limit_cents', 'verified_at_utc', 'proof'}
        proof = release.get('proof')
        proof_fields = {'manifest_sha256', 'artifact_id', 'artifact_digest', 'approval_sha256',
                        'log_sha256', 'failed_source_sha', 'no_session_create_requested'}
        if (set(release) != fields or type(proof) is not dict or set(proof) != proof_fields
                or not isinstance(release['released_by_run_id'], str)
                or not re.fullmatch(r'[1-9][0-9]*', release['released_by_run_id'])
                or release['released_by_run_id'] == entry['run_id']
                or release['failed_run_conclusion'] != 'failure'
                or type(release['observed_spend_cents']) is not int
                or type(release['limit_cents']) is not int
                or not 0 <= release['observed_spend_cents'] < release['limit_cents'] <= MAX_CENTS
                or not isinstance(release['verified_at_utc'], str)
                or any(type(proof[k]) is not str or not re.fullmatch(r'[a-f0-9]{64}', proof[k])
                       for k in ('manifest_sha256', 'approval_sha256', 'log_sha256'))
                or type(proof['failed_source_sha']) is not str
                or not re.fullmatch(r'[a-f0-9]{40}', proof['failed_source_sha'])
                or type(proof['artifact_id']) is not int or proof['artifact_id'] <= 0
                or type(proof['artifact_digest']) is not str
                or not re.fullmatch(r'sha256:[a-f0-9]{64}', proof['artifact_digest'])
                or proof['no_session_create_requested'] is not True
                or 'artifact_sha256' in entry or 'session_id' in entry):
            raise PilotError('Invalid reviewed pre-session release evidence')
        return  # Distinct proof of no creation request; never fabricate a session ID/404.
    # Two shapes: the session was seen then confirmed 404 (automatic), or, after the
    # reservation month closed, owner dashboard reconciliation backed by final
    # provider costs and a provider session listing (session_absent_confirmed False).
    if type(release) is dict and release.get('session_absent_confirmed') is False:
        recon = release.get('reconciliation')
        if (set(release) != RELEASE_FIELDS | {'reconciliation'} or type(recon) is not dict
                or set(recon) != RECONCILIATION_FIELDS
                or any(not isinstance(recon[k], str) or not re.fullmatch(r'[a-f0-9]{64}', recon[k])
                       for k in ('recovery_manifest_sha256', 'owner_reconciliation_sha256'))
                or recon['provider_session_listed'] is not False
                or recon['zero_cost_proven'] is not False  # rounded baseline: never proven
                or type(recon['pre_run_baseline_cents']) is not int
                or not 0 <= recon['pre_run_baseline_cents'] <= MAX_CENTS
                or type(recon['reservation_month_window']) is not list
                or len(recon['reservation_month_window']) != 2
                or not all(isinstance(t, str) for t in recon['reservation_month_window'])
                or not isinstance(recon['reservation_month_observed_at_utc'], str)
                or not Decimal(0) < _decimal(recon['added_cost_upper_bound_exclusive_usd'])
                <= _decimal(recon['accepted_added_cost_below_usd']) <= Decimal('0.05')
                or _decimal(recon['reservation_month_observed_spend_usd']) < 0):
            raise PilotError('Invalid reconciled reservation evidence')
        release = {k: v for k, v in release.items() if k != 'reconciliation'}
        release['session_absent_confirmed'] = True  # validated shape below; absence is reconciled
    if (type(release) is not dict or set(release) != RELEASE_FIELDS
            or not isinstance(release['released_by_run_id'], str)
            or not re.fullmatch(r'[1-9][0-9]*', release['released_by_run_id'])
            or release['released_by_run_id'] == entry['run_id']
            or release['failed_run_conclusion'] not in ('failure', 'cancelled', 'timed_out')
            or type(release['observed_spend_cents']) is not int or type(release['limit_cents']) is not int
            or not 0 <= release['observed_spend_cents'] < release['limit_cents'] <= MAX_CENTS
            or not isinstance(release['verified_at_utc'], str)
            or not isinstance(release['session_id'], str)
            or not re.fullmatch(r'sess_[A-Za-z0-9]+', release['session_id'])
            or release['session_absent_confirmed'] is not True
            or 'artifact_sha256' in entry or 'session_id' in entry):
        raise PilotError('Invalid released reservation evidence')


def month_now():
    return datetime.now(timezone.utc).strftime("%Y-%m")


# Settlement returns unused reserved budget. Spending policy (owner decision,
# option 1): the provider Costs API has no completeness watermark, so settlement
# is NOT proof that every charge has been reported. A run is settled only when
#   * its draft PR was created at least SETTLE_AFTER_HOURS before a fixed window
#     end (a UTC midnight), and
#   * two provider readings of month-to-date spend up to that window end, taken
#     at least SETTLE_STABLE_HOURS apart, are identical.
# Settled runs then count as that window reading plus SETTLE_MARGIN_CENTS instead
# of their full cap. Residual risk: charges reported later than both readings can
# exceed the margin; the provider-enforced project hard limit is the backstop.
SETTLE_MARGIN_CENTS = 1
SETTLE_AFTER_HOURS = 24
SETTLE_STABLE_HOURS = 6
STATE_KEYS = {"version", "project_id", "active", "months", "tasks"}
MONTH_RE = r"\d{4}-(0[1-9]|1[0-2])"
UTC_MIDNIGHT_RE = r"\d{4}-\d{2}-\d{2}T00:00:00\+00:00"


def _reading(value, keys):
    return (type(value) is dict and set(value) == keys
            and type(value.get('observed_spend_cents')) is int
            and 0 <= value['observed_spend_cents'] <= MAX_CENTS
            and isinstance(value.get('window_end_utc'), str)
            and re.fullmatch(UTC_MIDNIGHT_RE, value['window_end_utc']) is not None)


def _tasks_of(state, month, tasks):
    return (type(tasks) is list and tasks and len(set(tasks)) == len(tasks)
            and all(key in state['tasks'] and state['tasks'][key]['phase'] == 'published'
                    and state['tasks'][key]['month'] == month for key in tasks))


SETTLEMENT_KEYS = {'observed_spend_cents', 'window_end_utc', 'first_read_at_utc',
                   'confirmed_at_utc', 'settled_by_run_id', 'tasks'}
CANDIDATE_KEYS = {'observed_spend_cents', 'window_end_utc', 'first_read_at_utc', 'tasks'}


def validate_settlements(state):
    for name, keys in (('settlements', SETTLEMENT_KEYS), ('settlement_candidates', CANDIDATE_KEYS)):
        records = state.get(name, {})
        if type(records) is not dict or len(records) > 120:
            raise PilotError('Invalid ledger settlements')
        for month, record in records.items():
            if (not isinstance(month, str) or not re.fullmatch(MONTH_RE, month) or month not in state['months']
                    or not _reading(record, keys) or not record['window_end_utc'].startswith(month + '-')
                    or record['window_end_utc'].startswith(month + '-01T')
                    or not isinstance(record['first_read_at_utc'], str)
                    or not _tasks_of(state, month, record['tasks'])
                    or name == 'settlements' and (not isinstance(record['confirmed_at_utc'], str)
                        or not isinstance(record['settled_by_run_id'], str)
                        or not re.fullmatch(r"\d+", record['settled_by_run_id']))):
                raise PilotError('Invalid ledger settlements')
    for month, cand in state.get('settlement_candidates', {}).items():
        settled = state.get('settlements', {}).get(month, {}).get('tasks', [])
        if set(cand['tasks']) & set(settled):
            raise PilotError('Invalid ledger settlements')


def month_capacity_used(state, month):
    """Cents of the monthly ceiling in use: settled runs by stable window reading, others by full cap."""
    record = state.get('settlements', {}).get(month)
    settled = set(record['tasks']) if record else set()
    unsettled = sum(entry['budget_cents'] for key, entry in state['tasks'].items()
                    if entry['month'] == month and key not in settled)
    observed = record['observed_spend_cents'] + SETTLE_MARGIN_CENTS if record else 0
    return unsettled + observed


def _hours_between(a, b):
    from datetime import datetime
    return (datetime.fromisoformat(b) - datetime.fromisoformat(a)).total_seconds() / 3600


def settle(state, month, request, run_id):
    """Record a window reading; settle runs only when a prior reading of the same
    window, at least SETTLE_STABLE_HOURS earlier, is identical."""
    if not request:
        return state
    if (type(request) is not dict
            or set(request) != {'observed_spend_cents', 'window_end_utc', 'read_at_utc', 'tasks'}
            or not _reading({k: request[k] for k in ('observed_spend_cents', 'window_end_utc')},
                            {'observed_spend_cents', 'window_end_utc'})
            or not isinstance(request['read_at_utc'], str)
            or not _tasks_of(state, month, request['tasks'])):
        raise PilotError('Invalid settlement reading')
    result = deepcopy(state)
    settled = result.get('settlements', {}).get(month)
    already = set(settled['tasks']) if settled else set()
    if already & set(request['tasks']) or settled and (
            request['window_end_utc'] < settled['window_end_utc']
            or request['observed_spend_cents'] < settled['observed_spend_cents']):
        raise PilotError('Settlement reading is older than the recorded settlement')
    candidates = result.setdefault('settlement_candidates', {})
    cand = candidates.get(month)
    if (cand and cand['window_end_utc'] == request['window_end_utc']
            and cand['observed_spend_cents'] == request['observed_spend_cents']
            and set(cand['tasks']) <= set(request['tasks'])
            and _hours_between(cand['first_read_at_utc'], request['read_at_utc']) >= SETTLE_STABLE_HOURS):
        result.setdefault('settlements', {})[month] = {
            'observed_spend_cents': cand['observed_spend_cents'], 'window_end_utc': cand['window_end_utc'],
            'first_read_at_utc': cand['first_read_at_utc'], 'confirmed_at_utc': request['read_at_utc'],
            'settled_by_run_id': run_id, 'tasks': sorted(already | set(cand['tasks']))}
        remaining = sorted(set(request['tasks']) - set(cand['tasks']))
        if remaining:
            candidates[month] = {'observed_spend_cents': request['observed_spend_cents'],
                                 'window_end_utc': request['window_end_utc'],
                                 'first_read_at_utc': request['read_at_utc'], 'tasks': remaining}
        else:
            del candidates[month]
    elif (cand and cand['window_end_utc'] == request['window_end_utc']
            and cand['observed_spend_cents'] == request['observed_spend_cents']
            and set(cand['tasks']) <= set(request['tasks'])):
        pass  # identical reading but too soon: keep the earlier first reading
    else:
        candidates[month] = {'observed_spend_cents': request['observed_spend_cents'],
                             'window_end_utc': request['window_end_utc'],
                             'first_read_at_utc': request['read_at_utc'],
                             'tasks': sorted(request['tasks'])}
    if not candidates:
        del result['settlement_candidates']
    return result


def validate_state(state, project):
    if (type(state) is not dict or set(state) - {'settlements', 'settlement_candidates'} != STATE_KEYS
            or type(state["version"]) is not int or state["version"] != 1 or state["project_id"] != project
            or type(state["months"]) is not dict or type(state["tasks"]) is not dict
            or len(state["tasks"]) > 100 or len(state["months"]) > 120):
        raise PilotError("Invalid durable ledger")
    if state["active"] is not None and state["active"] not in state["tasks"]:
        raise PilotError("Missing active task record")
    totals = {}
    pending = []
    owner_runs = {'D-009': 0, 'D-010': 0, 'D-011': 0}
    live_owner_runs = 0
    for key, entry in state["tasks"].items():
        if (not isinstance(key, str) or type(entry) is not dict
                or not re.fullmatch(r"[a-z0-9-]+@[a-f0-9]{40}", key)
                or not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", entry.get("month", ""))
                or type(entry.get("budget_cents")) is not int
                or not 1 <= entry["budget_cents"] <= MAX_CENTS
                or entry.get("phase") not in ("reserved", "coded", "publishing", "published", "released")
                or not re.fullmatch(r"[a-f0-9]{64}", entry.get("fingerprint", ""))
                or not re.fullmatch(r"\d+", entry.get("run_id", ""))):
            raise PilotError("Invalid task ledger entry")
        # Released reservations still count: the ledger never forgets reserved budget.
        totals[entry["month"]] = totals.get(entry["month"], 0) + entry["budget_cents"]
        if 'owner_risk_acceptance' in entry:
            validate_owner_marker(entry['owner_risk_acceptance'])
            decision = entry['owner_risk_acceptance']['decision_id']
            if (decision == 'D-010' and (not key.startswith('auth-workspace-landing-v1@')
                    or entry['budget_cents'] > 300)
                    or decision == 'D-011' and entry['budget_cents'] > 300
                    or decision == 'D-009' and not key.startswith('technician-command-account-v1@')):
                raise PilotError('Owner decision does not cover this task or budget')
            owner_runs[decision] += 1
            if decision == 'D-009' and entry['phase'] != 'released':
                live_owner_runs += 1
        if entry['phase'] == 'released':
            validate_release(entry)
        elif 'release' in entry:
            raise PilotError('Release evidence on an unreleased task')
        if entry['phase'] not in ('published', 'released'):
            pending.append(key)
        if entry['phase'] in ('coded','publishing','published') and (
                not re.fullmatch(r'[a-f0-9]{64}',entry.get('artifact_sha256',''))
                or not re.fullmatch(r'sess_[A-Za-z0-9]+',entry.get('session_id',''))):
            raise PilotError('Missing durable artifact or session evidence')
        if entry['phase'] in ('publishing','published') and (
                not re.fullmatch(r'[a-f0-9]{40}',entry.get('candidate_commit',''))
                or not re.fullmatch(r'[a-f0-9]{64}',entry.get('validation_sha256',''))):
            raise PilotError('Missing durable publication evidence')
        if entry['phase'] == 'published' and (type(entry.get('draft_pr')) is not int or entry['draft_pr'] < 1):
            raise PilotError('Missing draft PR identity')
    if pending != ([] if state['active'] is None else [state['active']]):
        raise PilotError('Unreconciled task is missing its global lease')
    if live_owner_runs > 1 or owner_runs['D-009'] > MAX_OWNER_ATTEMPTS or owner_runs['D-010'] > 1:
        raise PilotError('Owner decision permits only one live pilot and bounded explicit retries')
    validate_settlements(state)  # after every entry is known to be well formed
    # months[] stays the full reservation history; the ceiling applies to capacity in use
    # (identical to the history total for any month without a settlement).
    if (totals != state["months"] or any(type(n) is not int or n < 0 for n in totals.values())
            or any(month_capacity_used(state, month) > MAX_CENTS for month in totals)):
        raise PilotError("Ledger cumulative reservations are inconsistent")
    return state


def reserve(state, project, task, sha, fingerprint, cents, run_id, month, owner_acceptance=None,
            settle_request=None):
    validate_state(state, project)
    state = settle(state, month, settle_request, run_id)
    validate_state(state, project)
    if owner_acceptance is not None:
        validate_owner_marker(owner_acceptance)
        decision = owner_acceptance['decision_id']
        prior = [entry for entry in state['tasks'].values()
                 if entry.get('owner_risk_acceptance', {}).get('decision_id') == decision]
        if decision == 'D-011':
            # Standing monthly authorization: many runs, each still a unique task@sha,
            # bounded per run (300) and by the monthly ledger ceiling below.
            if any(key.split('@', 1)[0] == task for key in state['tasks']):
                raise PilotError('Reviewed task intent is consumed across source and month changes')
            if cents > 300:
                raise PilotError('Standing authorization caps each run at 300 cents')
            prior = []
        if decision == 'D-010' and prior:
            raise PilotError('Workspace owner acceptance is consumed, including failed or released runs')
        if prior:
            # A failed attempt stays consumed. Only a fresh acceptance that names the
            # exact released run it supersedes may authorize another attempt.
            released = [entry for entry in prior if entry['phase'] == 'released']
            if (len(released) != len(prior) or len(prior) >= MAX_OWNER_ATTEMPTS
                    or owner_acceptance.get('supersedes_run_id')
                    not in {entry['run_id'] for entry in released}
                    or any(entry['owner_risk_acceptance'].get('supersedes_run_id')
                           == owner_acceptance['supersedes_run_id'] for entry in prior)):
                raise PilotError('Owner pilot acceptance is consumed, including failed or uncertain runs')
        elif 'supersedes_run_id' in owner_acceptance:
            raise PilotError('Nothing to supersede')
    key = task + "@" + sha
    if (state["active"] is not None or key in state["tasks"]
            or state["months"] and month < max(state["months"])
            or type(cents) is not int or not 1 <= cents <= MAX_CENTS
            or month_capacity_used(state, month) + cents > MAX_CENTS):
        raise PilotError("Replay, active/uncertain lease or cumulative budget blocks this run")
    result = deepcopy(state)
    result["tasks"][key] = {"fingerprint": fingerprint, "budget_cents": cents,
                            "run_id": run_id, "month": month, "phase": "reserved"}
    if owner_acceptance is not None:
        result['tasks'][key]['owner_risk_acceptance'] = deepcopy(owner_acceptance)
    result["active"] = key
    result["months"][month] = result["months"].get(month, 0) + cents
    validate_state(result, project)
    return result, key


class Ledger:
    def __init__(self, github, project):
        if not re.fullmatch(r"proj_[A-Za-z0-9]+", project):
            raise PilotError("Invalid ledger project")
        self.github, self.project = github, project

    def load(self):
        ref = self.github.request("GET", PREFIX + "/git/ref/" + REF)
        if ref.get("ref") != "refs/" + REF or ref["object"].get("type") != "commit":
            raise PilotError("Invalid ledger ref")
        sha = ref["object"]["sha"]
        commit = self.github.request("GET", PREFIX + "/git/commits/" + sha)
        tree = self.github.request("GET", PREFIX + "/git/trees/" + commit["tree"]["sha"])
        items = tree.get("tree", [])
        if (tree.get("truncated") is True or len(items) != 1 or items[0].get("path") != "ledger.json"
                or items[0].get("mode") != "100644" or items[0].get("type") != "blob"):
            raise PilotError("Ledger tree is not canonical")
        try:
            state = json.loads(self.github.blob(items[0]["sha"]))
        except (ValueError, UnicodeError):
            raise PilotError("Invalid ledger JSON") from None
        return sha, validate_state(state, self.project)

    def _commit(self, state, parent):
        validate_state(state, self.project)
        tree = self.github.request("POST", PREFIX + "/git/trees", {
            "tree": [{"path": "ledger.json", "mode": "100644", "type": "blob",
                      "content": json.dumps(state, sort_keys=True)}]})
        return self.github.request("POST", PREFIX + "/git/commits", {
            "message": "Skycar executor durable reservation audit", "tree": tree["sha"],
            "parents": [parent] if parent else []})["sha"]

    def initialize(self):
        try:
            self.github.request("GET", PREFIX + "/git/ref/" + REF)
        except GitHubError as exc:
            if exc.status_code != 404:
                raise
        else:
            raise PilotError("Ledger already exists; never reinitialize or reset")
        state = {"version": 1, "project_id": self.project, "active": None, "months": {}, "tasks": {}}
        sha = self._commit(state, None)
        # POST create is atomic: a concurrent initializer receives 422, no overwrite.
        self.github.request("POST", PREFIX + "/git/refs", {"ref": "refs/" + REF, "sha": sha})

    def save(self, expected_sha, state):
        # Sibling commits based on the same old parent cannot both fast-forward.
        sha = self._commit(state, expected_sha)
        self.github.request("PATCH", PREFIX + "/git/refs/" + REF, {"sha": sha, "force": False})
        return sha

    def claim(self, task, sha, fingerprint, cents, run_id, owner_acceptance=None, settle_request=None):
        parent, state = self.load()
        state, key = reserve(state, self.project, task, sha, fingerprint, cents, run_id, month_now(),
                             owner_acceptance, settle_request)
        self.save(parent, state)
        return key

    def entry(self, key, fingerprint, run_id):
        parent, state = self.load()
        if state["active"] != key:
            raise PilotError("Task does not hold the global lease")
        entry = state["tasks"][key]
        if entry["fingerprint"] != fingerprint or entry["run_id"] != run_id:
            raise PilotError("Task lease does not match this exact workflow invocation")
        return parent, state, entry

    def advance(self, key, fingerprint, run_id, old_phase, new_phase, **evidence):
        parent, state, entry = self.entry(key, fingerprint, run_id)
        if entry["phase"] != old_phase or (old_phase, new_phase) not in (
                ("reserved", "coded"), ("coded", "publishing"), ("publishing", "published")):
            raise PilotError("Invalid durable task transition")
        if set(evidence) & set(entry):
            raise PilotError("Cannot overwrite immutable ledger evidence")
        entry.update(evidence, phase=new_phase)
        if new_phase == "published":
            state["active"] = None
        self.save(parent, state)

    def release(self, run_id, release, expected_parent=None):
        """Free the lease of a pre-artifact reservation; keep its record and budget."""
        parent, state = self.load()
        if expected_parent is not None and parent != expected_parent:
            raise PilotError('Ledger changed since the recovery checks')
        key = state['active']
        entry = state['tasks'].get(key) if key else None
        if (entry is None or entry['phase'] != 'reserved' or entry['run_id'] != run_id
                or 'artifact_sha256' in entry or 'session_id' in entry):
            raise PilotError('Only the active pre-artifact reservation of that run can be released')
        entry.update(phase='released', release=deepcopy(release))
        state['active'] = None
        self.save(parent, state)
        return key
