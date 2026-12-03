# Coordinator lease prototype

This offline component implements a repo-wide exclusive preparation cycle and
fenced handoffs in a separate CAS state. It is not installed, has no network or
credential access, and does not enable paid coding, approvals or deployments.
Existing protected-executor requirements remain in force.

`Coordinator` binds each claim to repository, unique cycle ID, owner, task, exact
source SHA, increasing epoch and a maximum 30-minute expiry. Expired claims never
become free automatically. Recovery requires the exact observed revision/token
and a reviewed evidence digest. A stale holder cannot stage handoffs or release
a new claim. CAS conflicts stop immediately and require source/task/output refresh.
Released and reconciled cycle IDs remain recorded and cannot be replayed.

Only `stage_handoff` is authoritative publication: it appends a content-hashed,
source-bound handoff to the same CAS state transaction. External delivery is
explicitly disabled. A prior lease check does not fence a later GitHub issue
comment, PR creation or branch write: the holder could pause between those calls
and resume after expiry. Do not use this prototype as permission for those writes.

## Host contract and installation review

A deployment needs a reviewed host adapter; none is included or initialized here.
The intended dedicated ref is `refs/notes/skycar-team-coordination-v1`. Never use the
paid coding ledger, application branch or Git notes budget state.

Before installation, an independent reviewer must verify:

1. The adapter reads the exact control-ref commit and validates the JSON state;
   `commit_state` writes only coordinator state and creates a commit with exactly
   that observed commit as its sole parent.
2. `advance_ref` is an atomic, non-force fast-forward update with the observed
   revision. The currently exposed GitHub connector accepts branch names, so it
   is not an installed adapter for this notes namespace. A reviewed Git transport
   or equivalent adapter must establish actual server rejection semantics.
   Two commits with the same parent cannot both fast-forward the same ref.
   A check followed by a force update does not satisfy this contract.
3. A real backend concurrency test creates two competing sibling state commits,
   accepts exactly one, and rejects stale-release and stale-publication attempts.
   Offline fake-store results below do not prove this backend behavior.
4. The dedicated ref cannot invoke privileged builds or deployments, cannot be
   reset/deleted by workers, and is inaccessible to generated code. Initialization
   is one reviewed foreground action; missing state must block scheduled writes.
5. Time comes from a trusted observation, lease expiry is checked before each CAS,
   workers are stopped before recovery, and recovery evidence inventories partial
   outputs. A digest records a decision; Python cannot establish human approval.
   The offline state machine checks the supplied observation, not actual server
   commit time: a paused host could submit an otherwise current CAS after expiry.
   CAS still fences it after a newer state wins, but strict wall-clock expiry
   requires host-side validation at the atomic commit boundary. No such backend
   guarantee is proven here.
6. Any later external publication needs a separately reviewed transactional outbox
   consumer with durable idempotency/fencing appropriate to that destination.
   Until then scheduled cycles remain read-only outside coordinator state.

The store is append-only in history; retention/compaction needs a reviewed design
before high-volume use. No lease renewal or automatic crashed-cycle takeover is
implemented. Refresh and obtain a new cycle after a normal release.

## Verification

```sh
python -m unittest discover -s tests/coordination -v
```

Fourteen offline tests cover competing claims, live/expired ownership, explicit
reconciliation, stale snapshots/holders, source/task binding, duplicate/replayed
handoffs, CAS failure without retry, corrupt state, clock/duration boundaries and
Git sibling fast-forward rejection. No real backend, external delivery, paid run
or background schedule is exercised by those tests.
