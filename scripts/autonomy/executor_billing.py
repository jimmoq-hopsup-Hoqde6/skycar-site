"""Read-only provider verification. Never accepts operator supplied budget evidence."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_CEILING
import re
import time
import math
from bounded_coding_pilot import MAX_CENTS, PilotError
from executor_diagnostics import diagnostic_gate


def validate_proof(proof, project, requested, now=None, require_headroom=True):
    def reject(reason):
        failure = PilotError('Provider budget evidence rejected')
        failure._skycar_billing_reason = reason
        if reason == 'enforcement':
            status = proof['enforcement']
            if status is None:
                failure._skycar_enforcement = 'missing'
            elif type(status) is str and status == 'enforcing':
                failure._skycar_enforcement = 'enforcing'
            else:
                failure._skycar_enforcement = 'unrecognized'
        raise failure

    fields = {"project_id", "currency", "interval", "limit_cents", "enforcement",
              "observed_spend_cents", "verified_at_utc"}
    if type(proof) is not dict or set(proof) != fields:
        reject('schema')
    if not re.fullmatch(r"proj_[A-Za-z0-9]+", project) or proof['project_id'] != project:
        reject('project')
    # Owner-authorized pilot policy: accept the observed inactive state only
    # with dashboard hard-limit verification as a manual precondition. This
    # does not establish that inactive proves enforcement is enabled.
    for field in ('currency', 'interval', 'enforcement'):
        if proof[field] != {'currency': 'USD', 'interval': 'month', 'enforcement': 'inactive'}[field]:
            reject(field)
    if type(requested) is not int or not 1 <= requested <= MAX_CENTS:
        reject('requested_budget')
    if type(proof['limit_cents']) is not int:
        reject('limit_type')
    if not 1 <= proof['limit_cents'] <= MAX_CENTS:
        reject('limit_range')
    if type(proof['observed_spend_cents']) is not int:
        reject('spend_type')
    if not 0 <= proof['observed_spend_cents'] < proof['limit_cents']:
        reject('spend_range')
    if require_headroom and proof['observed_spend_cents'] + requested > proof['limit_cents']:
        reject('headroom')
    try:
        verified = datetime.fromisoformat(proof["verified_at_utc"])
        current = datetime.now(timezone.utc) if now is None else now
        if verified.utcoffset() is None or not 0 <= (current - verified).total_seconds() <= 30:
            raise ValueError()
    except (TypeError, ValueError, OverflowError):
        reject('freshness')
    return dict(proof)


class ProviderBilling:
    def __init__(self, client):
        self.client = client

    def month_observed_spend(self, project, month):
        """Unrounded observed provider spend for an ended UTC month (YYYY-MM).

        The Costs API reports aggregate amounts for a time window; it does not
        certify a month as finalized, so this is an observation with its window
        and time, never a settlement receipt."""
        if not re.fullmatch(r"proj_[A-Za-z0-9]+", project) or not re.fullmatch(r"20[0-9]{2}-(0[1-9]|1[0-2])", month):
            raise PilotError("Invalid project or month")
        start = datetime.strptime(month + '-01', '%Y-%m-%d').replace(tzinfo=timezone.utc)
        end = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
        if end > datetime.now(timezone.utc):
            raise PilotError("Month has not ended")
        with diagnostic_gate('billing_costs'):
            total = self._costs(project, int(start.timestamp()), int(end.timestamp()))
        return {'usd': total, 'window_start_utc': start.isoformat(), 'window_end_utc': end.isoformat(),
                'observed_at_utc': datetime.now(timezone.utc).isoformat()}

    def window_spend_cents(self, project, start, end):
        """Observed spend for [start, end) rounded up to cents. An observation, not a
        settlement receipt: the Costs API has no completeness watermark."""
        if (not re.fullmatch(r"proj_[A-Za-z0-9]+", project) or start.utcoffset() != timedelta(0)
                or end.utcoffset() != timedelta(0) or not start < end <= datetime.now(timezone.utc)):
            raise PilotError("Invalid spend window")
        with diagnostic_gate('billing_costs'):
            total = self._costs(project, int(start.timestamp()), int(end.timestamp()))
        return int((total * 100).to_integral_value(rounding=ROUND_CEILING))

    def verify(self, project, requested, require_headroom=True):
        if not re.fullmatch(r"proj_[A-Za-z0-9]+", project):
            raise PilotError("Invalid project ID")
        with diagnostic_gate('billing_costs'):
            now = datetime.now(timezone.utc)
            start = int(now.replace(day=1, hour=0, minute=0, second=0, microsecond=0).timestamp())
            total, costs_at = self._costs(project, start, int(now.timestamp()) + 1, rolling=True)
        return self._proof(project, requested, require_headroom, total, verified_at=costs_at)

    def _costs(self, project, start, end, *, rolling=False):
        def read():
            # Restart the whole paginated snapshot after a cooldown. A current
            # budget query must cover the new present, not the pre-cooldown time.
            costs_at = datetime.now(timezone.utc)
            query_end = int(costs_at.timestamp()) + 1 if rolling else end
            total = self._costs_once(project, start, query_end)
            return (total, costs_at) if rolling else total
        return self._paced_costs(read)

    def _costs_once(self, project, start, end):
        total = Decimal(0)
        page = None
        seen = set()
        for _ in range(10):
            options = {"page": page} if page is not None else {}
            costs = self.client.admin.organization.usage.costs(start_time=start, end_time=end,
                project_ids=[project], group_by=["project_id"], limit=31, **options)
            for bucket in costs.data:
                for row in bucket.results:
                    if (row.object != "organization.costs.result" or row.project_id != project
                            or row.amount is None or row.amount.currency != "usd"
                            or type(row.amount.value) not in (int, float)):
                        raise PilotError("Unverifiable project cost data")
                    value = Decimal(str(row.amount.value))
                    if not value.is_finite():
                        raise PilotError("Invalid cost amount")
                    total += max(value, Decimal(0))
            if costs.has_more is False:
                break
            page = costs.next_page
            if not isinstance(page, str) or not page or page in seen:
                raise PilotError("Unverifiable cost pagination")
            seen.add(page)
        else:
            raise PilotError("Project cost pagination exceeds bounds")
        return total

    def _paced_costs(self, read):
        """One paced restart of a read-only Costs snapshot, never coding.

        SDK retries can exhaust within seconds when an organization limits billing
        reads by the minute. Give one cooldown after those bounded retries. Longer
        provider delays fail closed; no cost proof is cached or made artificially fresh.
        """
        try:
            return read()
        except Exception as exc:
            if getattr(exc, 'status_code', None) != 429:
                raise
            headers = getattr(getattr(exc, 'response', None), 'headers', {})
            raw = headers.get('retry-after') if hasattr(headers, 'get') else None
            try:
                delay = 60.0 if raw is None else float(raw)
            except (TypeError, ValueError):
                raise exc from None
            if not math.isfinite(delay) or not 0 <= delay <= 60:
                raise
            time.sleep(60)  # At least the accepted provider delay; at most one minute.
        return read()

    def _proof(self, project, requested, require_headroom, total, *, verified_at=None):
        with diagnostic_gate('billing_project'):
            record = self.client.admin.organization.projects.retrieve(project)
            if record.id != project or record.status != "active":
                raise PilotError("Provider did not confirm an active project")
        with diagnostic_gate('billing_hard_limit'):
            limit = self.client.admin.organization.projects.spend_limit.retrieve(project)
            if limit.object != "project.spend_limit":
                raise PilotError("Provider did not return a project hard limit")
        with diagnostic_gate('billing_proof'):
            proof = {"project_id": project, "currency": limit.currency, "interval": limit.interval,
                     "limit_cents": limit.threshold_amount, "enforcement": limit.enforcement.status,
                     "observed_spend_cents": int((total * 100).to_integral_value(rounding=ROUND_CEILING)),
                     "verified_at_utc": (verified_at or datetime.now(timezone.utc)).isoformat()}
            return validate_proof(proof, project, requested, require_headroom=require_headroom)
