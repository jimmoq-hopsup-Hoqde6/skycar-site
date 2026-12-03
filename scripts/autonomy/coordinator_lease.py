"""Credential-free coordinator state machine; persistence is supplied by a CAS host.

The dedicated control ref is NOT the protected coding ledger. A lease authorizes
only staging handoffs in this state; it cannot fence unrelated GitHub API writes.
"""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import hashlib
import json
import re

SCHEMA = 1
MAX_LEASE_SECONDS = 1800
CONTROL_REF = "refs/notes/skycar-team-coordination-v1"
SHA = re.compile(r"^[0-9a-f]{40}$")
DIGEST = re.compile(r"^[0-9a-f]{64}$")
ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$")


class CoordinationError(ValueError):
    pass


def _need(ok, message):
    if not ok:
        raise CoordinationError(message)


def _utc(value):
    _need(isinstance(value, datetime) and value.tzinfo is not None,
          "A trusted timezone-aware observation is required")
    return value.astimezone(timezone.utc)


def _stamp(value):
    return _utc(value).isoformat()


def _parse(value):
    try:
        return _utc(datetime.fromisoformat(value))
    except (TypeError, ValueError) as exc:
        raise CoordinationError("Invalid persisted timestamp") from exc


def _id(value):
    return isinstance(value, str) and ID.fullmatch(value) is not None


def initial_state(repository):
    _need(isinstance(repository, str) and len(repository.split('/')) == 2 and
          all(_id(part) for part in repository.split('/')), "Invalid repository")
    return {"schema": SCHEMA, "repository": repository, "epoch": 0,
            "lease": None, "cycles": {}, "handoffs": [], "recoveries": []}


def validate_state(state, repository):
    _need(type(state) is dict and set(state) == {
        "schema", "repository", "epoch", "lease", "cycles", "handoffs", "recoveries"},
        "Invalid coordinator state shape")
    _need(type(state["schema"]) is int and state["schema"] == SCHEMA and
          state["repository"] == repository,
          "Coordinator schema or repository mismatch")
    _need(type(state["epoch"]) is int and state["epoch"] >= 0, "Invalid epoch")
    _need(type(state["cycles"]) is dict and type(state["handoffs"]) is list and
          type(state["recoveries"]) is list, "Invalid coordinator history")
    for cycle, record in state["cycles"].items():
        _need(_id(cycle) and type(record) is dict and set(record) == {
            "epoch", "owner", "task", "source_sha", "status", "acquired_at", "expires_at"},
            "Invalid cycle record")
        _need(type(record["epoch"]) is int and 0 < record["epoch"] <= state["epoch"] and
              _id(record["owner"]) and _id(record["task"]) and
              isinstance(record["source_sha"], str) and SHA.fullmatch(record["source_sha"]) and
              record["status"] in {"active", "released", "reconciled"}, "Invalid cycle binding")
        duration = (_parse(record["expires_at"]) - _parse(record["acquired_at"])).total_seconds()
        _need(0 < duration <= MAX_LEASE_SECONDS, "Invalid cycle times")
    _need(sorted(r["epoch"] for r in state["cycles"].values()) ==
          list(range(1, state["epoch"] + 1)), "Invalid cycle epoch history")
    seen = set()
    for handoff in state["handoffs"]:
        _need(type(handoff) is dict and set(handoff) == {
            "id", "cycle", "epoch", "task", "source_sha", "role", "content", "sha256",
            "recorded_at", "external_delivery"}, "Invalid handoff record")
        _need(_id(handoff["cycle"]), "Invalid handoff cycle")
        record = state["cycles"].get(handoff["cycle"])
        _need(record is not None and all(handoff[k] == record[k] for k in (
            "epoch", "task", "source_sha")) and _id(handoff["role"]) and
            isinstance(handoff["content"], str) and
            0 < len(handoff["content"].encode('utf-8')) <= 65536,
            "Invalid handoff binding")
        digest = hashlib.sha256(handoff["content"].encode('utf-8')).hexdigest()
        _need(handoff["sha256"] == digest and handoff["id"] ==
              f'{handoff["cycle"]}:{handoff["role"]}:{digest}' and
              handoff["id"] not in seen and handoff["external_delivery"] == "disabled",
              "Invalid handoff integrity")
        seen.add(handoff["id"])
        _need(_parse(record["acquired_at"]) <= _parse(handoff["recorded_at"]) <
              _parse(record["expires_at"]), "Invalid handoff chronology")
    recovered = set()
    for recovery in state["recoveries"]:
        _need(type(recovery) is dict and set(recovery) == {
            "cycle", "epoch", "evidence_sha256", "observed_revision", "recorded_at"},
            "Invalid recovery record")
        _need(_id(recovery["cycle"]), "Invalid recovery cycle")
        record = state["cycles"].get(recovery["cycle"])
        _need(record is not None and record["status"] == "reconciled" and
              recovery["epoch"] == record["epoch"] and
              isinstance(recovery["evidence_sha256"], str) and
              DIGEST.fullmatch(recovery["evidence_sha256"]) and
              isinstance(recovery["observed_revision"], str) and
              SHA.fullmatch(recovery["observed_revision"]), "Invalid recovery binding")
        _need(recovery["cycle"] not in recovered and
              _parse(recovery["recorded_at"]) >= _parse(record["expires_at"]),
              "Invalid recovery chronology or duplicate")
        recovered.add(recovery["cycle"])
    _need(recovered == {c for c, r in state["cycles"].items() if r["status"] == "reconciled"},
          "Reconciled cycles require recovery records")
    lease = state["lease"]
    active = [c for c, r in state["cycles"].items() if r["status"] == "active"]
    if lease is None:
        _need(not active, "Active cycle without lease")
        return
    _need(type(lease) is dict and set(lease) == {
        "cycle", "owner", "task", "source_sha", "epoch", "acquired_at", "expires_at"},
        "Invalid lease shape")
    cycle = lease["cycle"]
    _need(_id(cycle), "Invalid lease cycle")
    _need(active == [cycle] and lease["epoch"] == state["epoch"], "Lease/history mismatch")
    record = state["cycles"][cycle]
    _need(all(record[k] == lease[k] for k in ("owner", "task", "source_sha", "epoch", "acquired_at", "expires_at")),
          "Lease binding mismatch")
    duration = (_parse(lease["expires_at"]) - _parse(lease["acquired_at"])).total_seconds()
    _need(0 < duration <= MAX_LEASE_SECONDS, "Invalid lease duration")


def canonical(state):
    return json.dumps(state, sort_keys=True, separators=(',', ':'), ensure_ascii=True) + '\n'


class Coordinator:
    """store.read() -> (opaque revision, state); store.cas(old, state) -> revision.

    cas MUST atomically reject a changed revision. All methods are one-shot: a
    rejected CAS never retries, because task/source/existing outputs need refresh.
    """
    def __init__(self, store, repository):
        self.store = store
        self.repository = repository

    def _read(self):
        revision, state = self.store.read()
        validate_state(state, self.repository)
        return revision, deepcopy(state)

    def _save(self, revision, state):
        validate_state(state, self.repository)
        return self.store.cas(revision, state)

    def acquire(self, *, cycle, owner, task, source_sha, now, seconds=900):
        now = _utc(now)
        _need(all(_id(v) for v in (cycle, owner, task)) and
              isinstance(source_sha, str) and SHA.fullmatch(source_sha), "Invalid request binding")
        _need(type(seconds) is int and 0 < seconds <= MAX_LEASE_SECONDS, "Invalid lease duration")
        revision, state = self._read()
        _need(cycle not in state["cycles"], "Cycle IDs cannot be reused")
        if state["lease"] is not None:
            expired = now >= _parse(state["lease"]["expires_at"])
            raise CoordinationError("Expired cycle requires explicit reconciliation" if expired
                                    else "Another coordinator owns the lease")
        epoch = state["epoch"] + 1
        lease = dict(cycle=cycle, owner=owner, task=task, source_sha=source_sha, epoch=epoch,
                     acquired_at=_stamp(now), expires_at=_stamp(now + timedelta(seconds=seconds)))
        state["epoch"] = epoch
        state["lease"] = lease
        state["cycles"][cycle] = {k: lease[k] for k in ("owner", "task", "source_sha", "epoch", "acquired_at", "expires_at")}
        state["cycles"][cycle]["status"] = "active"
        self._save(revision, state)
        return deepcopy(lease)

    def _owned(self, state, token, now):
        now = _utc(now)
        _need(type(token) is dict and type(token.get("epoch")) is int and
              state["lease"] == token, "Stale or foreign fencing token")
        _need(_parse(token["acquired_at"]) <= now < _parse(token["expires_at"]),
              "Lease expired or clock moved backwards")

    def stage_handoff(self, token, *, source_sha, task, role, content, now):
        """Authoritative publication to CAS state only, never a GitHub comment."""
        revision, state = self._read()
        self._owned(state, token, now)
        _need(source_sha == token["source_sha"] and task == token["task"],
              "Source or task changed; acquire a fresh cycle")
        _need(_id(role) and isinstance(content, str) and 0 < len(content.encode('utf-8')) <= 65536,
              "Invalid handoff")
        content_hash = hashlib.sha256(content.encode('utf-8')).hexdigest()
        key = f'{token["cycle"]}:{role}:{content_hash}'
        _need(not any(h["id"] == key for h in state["handoffs"]), "Handoff already staged")
        state["handoffs"].append(dict(id=key, cycle=token["cycle"], epoch=token["epoch"],
            task=task, source_sha=source_sha, role=role, content=content, sha256=content_hash,
            recorded_at=_stamp(now), external_delivery="disabled"))
        return self._save(revision, state)

    def release(self, token, *, now):
        revision, state = self._read()
        self._owned(state, token, now)
        state["cycles"][token["cycle"]]["status"] = "released"
        state["lease"] = None
        return self._save(revision, state)

    def reconcile_expired(self, *, expected_revision, expected_token, evidence_sha256, now):
        """Caller supplies a reviewed recovery-evidence digest, not self-attestation.

        Host must verify evidence includes stopped workers and reconciled outputs.
        This method records that explicit decision; it cannot verify people/reviews.
        """
        now = _utc(now)
        revision, state = self._read()
        _need(type(expected_token) is dict and type(expected_token.get("epoch")) is int and
              revision == expected_revision and state["lease"] == expected_token and
              state["lease"] is not None, "Recovery snapshot changed")
        _need(now >= _parse(expected_token["expires_at"]), "Cannot recover a live lease")
        _need(isinstance(evidence_sha256, str) and DIGEST.fullmatch(evidence_sha256),
              "Reviewed reconciliation evidence digest required")
        state["recoveries"].append(dict(cycle=expected_token["cycle"], epoch=expected_token["epoch"],
            evidence_sha256=evidence_sha256, observed_revision=revision, recorded_at=_stamp(now)))
        state["cycles"][expected_token["cycle"]]["status"] = "reconciled"
        state["lease"] = None
        return self._save(revision, state)


class GitRefStore:
    """Adapter contract for a host with a dedicated, pre-initialized control ref.

    Host methods: read_state(ref)->(commit_sha, dict),
    commit_state(parent_sha, text)->new_commit_sha,
    advance_ref(ref, expected_sha, new_sha, force=False)->None.
    New commit MUST have exactly the observed SHA as its only parent; advance_ref
    MUST be atomic non-force fast-forward. Two competing children then cannot both
    update the ref. A check-then-force REST update is NOT acceptable.
    """
    def __init__(self, host):
        self.host = host

    def read(self):
        return self.host.read_state(CONTROL_REF)

    def cas(self, expected_revision, state):
        _need(isinstance(expected_revision, str) and SHA.fullmatch(expected_revision),
              "Invalid git revision")
        new_sha = self.host.commit_state(expected_revision, canonical(state))
        _need(isinstance(new_sha, str) and SHA.fullmatch(new_sha), "Invalid state commit")
        self.host.advance_ref(CONTROL_REF, expected_sha=expected_revision,
                              new_sha=new_sha, force=False)
        return new_sha
