"""Fail closed before inference/publication unless generated-branch builds are suppressed."""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
import re
from bounded_coding_pilot import MAX_CENTS, PilotError, REPOSITORY, git

GUARD = "!startsWith(github.head_ref || github.ref_name, 'agent/')"
POLICY = 'scripts/autonomy/generated-build-policy.json'
OWNER_DECISION = 'D-009'
OWNER_CHECKLIST = {'unused_apps_suspended_or_uninstalled',
                   'preview_secrets_removed_and_tracking_off', 'dedicated_credentials_verified'}
WORKSPACE_OWNER_DECISION = 'D-010'
WORKSPACE_OWNER_MAX_CENTS = 300
WORKSPACE_OWNER_CHECKLIST = {'reviewed_assistant_evidence',
    'accepts_unverified_external_build_risk', 'provider_hard_limit_confirmed',
    'supervised_draft_only_understood'}
# D-011: one owner authorization for a calendar month covering many draft-only runs
# of named, already-reviewed registry tasks, instead of one acceptance per run.
STANDING_DECISION = 'D-011'
STANDING_VARIABLE = 'SKYCAR_STANDING_AUTHORIZATION'
STANDING_MAX_RUN_CENTS = 300
STANDING_MAX_TASKS = 20
STANDING_CHECKLIST = {'reviewed_task_registry_only', 'provider_hard_limit_confirmed',
                      'accepts_unverified_external_build_risk', 'draft_only_runs_understood',
                      'understands_reservation_is_not_a_charge_cap'}
STANDING_FIELDS = {'version', 'attestation_type', 'decision_id', 'repository', 'reviewer',
                   'policy_sha256', 'project_id', 'month', 'allowed_tasks', 'max_run_cents',
                   'draft_only', 'independent_review', 'checklist', 'verified_at_utc', 'expires_at_utc', 'cost_control'}


def next_month_start(month):
    start = datetime.strptime(month + '-01', '%Y-%m-%d').replace(tzinfo=timezone.utc)
    return (start.replace(day=28) + timedelta(days=4)).replace(day=1)


def require_standing_authorization(raw, digest, context, now=None):
    """Validate a D-011 monthly owner authorization against this exact run."""
    import executor_tasks  # local: the closed registry imports this module's dependencies
    if not raw or len(raw.encode()) > 4096:
        raise PilotError('Standing owner authorization is required')
    value = decode(raw)
    current = datetime.now(timezone.utc) if now is None else now
    try:
        verified = datetime.fromisoformat(value['verified_at_utc'])
        expires = datetime.fromisoformat(value['expires_at_utc'])
        month_end = next_month_start(value['month'])
    except (KeyError, TypeError, ValueError, OverflowError):
        raise PilotError('Standing owner authorization is expired or invalid') from None
    tasks = value.get('allowed_tasks')
    def registered(task):
        try:
            executor_tasks.select(task)
            return True
        except PilotError:
            return False
    if (type(value) is not dict or set(value) != STANDING_FIELDS or type(value['version']) is not int
            or value['version'] != 1 or value['attestation_type'] != 'owner_standing_authorization'
            or value['decision_id'] != STANDING_DECISION or value['repository'] != REPOSITORY
            or not isinstance(value['reviewer'], str)
            or value['reviewer'].lower() != REPOSITORY.split('/')[0].lower()
            or value['policy_sha256'] != digest
            or value['cost_control'] != 'provider_project_cap_only'
            or value['draft_only'] is not True or value['independent_review'] is not False
            or type(value['max_run_cents']) is not int
            or not 1 <= value['max_run_cents'] <= STANDING_MAX_RUN_CENTS
            or type(tasks) is not list or not 1 <= len(tasks) <= STANDING_MAX_TASKS
            or len(set(map(str, tasks))) != len(tasks)
            or not all(isinstance(task, str) and registered(task) for task in tasks)
            or type(value['checklist']) is not dict or set(value['checklist']) != STANDING_CHECKLIST
            or any(answer is not True for answer in value['checklist'].values())
            or verified.utcoffset() != timedelta(0) or expires.utcoffset() != timedelta(0)
            or value['month'] != current.strftime('%Y-%m')
            or not verified <= current < expires or expires > month_end
            or not timedelta(0) < expires - verified <= timedelta(days=31)):
        raise PilotError('Standing owner authorization is invalid, expired or for another month')
    if (type(context) is not dict
            or set(context) != {'run_id', 'project_id', 'task_id', 'budget_cents', 'request_fingerprint'}
            or context['project_id'] != value['project_id'] or context['task_id'] not in tasks
            or type(context['budget_cents']) is not int
            or not 1 <= context['budget_cents'] <= value['max_run_cents']):
        raise PilotError('Standing owner authorization does not cover this task, project or budget')
    return digest


def decode(raw):
    def unique(pairs):
        value = {}
        for key, item in pairs:
            if key in value: raise PilotError('Duplicate build-security evidence key')
            value[key] = item
        return value
    try: return json.loads(raw, object_pairs_hook=unique)
    except (ValueError, UnicodeError): raise PilotError('Invalid build-security evidence') from None


def source(root, sha, path):
    entry = git(root, 'ls-tree', sha, '--', path).decode().split()
    if len(entry) != 4 or entry[:2] != ['100644', 'blob']:
        raise PilotError('Build policy requires committed regular files')
    raw = git(root, 'show', sha+':'+path)
    if len(raw) > 256_000: raise PilotError('Build policy file exceeds bounds')
    return raw


def guarded_jobs(raw):
    text = raw.decode('utf-8')
    jobs = text.partition('\njobs:\n')[2]
    blocks = re.split(r'(?m)^  [A-Za-z0-9_-]+:\s*$', jobs)[1:]
    if not blocks: raise PilotError('No reviewed build jobs found')
    for block in blocks:
        conditions = re.findall(r'(?m)^    if: (.+)$', block)
        if len(conditions) != 1: raise PilotError('Every job must suppress generated branches')
        expression = decode(conditions[0])
        if not isinstance(expression, str) or not (expression == GUARD or expression.startswith(GUARD+' && (')):
            raise PilotError('Generated-branch job guard is missing')


def policy_digest(root, sha):
    if not re.fullmatch(r'[a-f0-9]{40}', sha) or git(root, 'rev-parse', 'HEAD').decode().strip() != sha:
        raise PilotError('Build-policy source differs from approved source')
    policy = decode(source(root, sha, POLICY))
    if (type(policy) is not dict or set(policy) != {'version', 'repository', 'branch_prefix', 'files'}
            or type(policy['version']) is not int or policy['version'] != 1
            or policy['repository'] != REPOSITORY or policy['branch_prefix'] != 'agent/'
            or type(policy['files']) is not dict):
        raise PilotError('Invalid generated-build policy')
    workflows = git(root, 'ls-tree', '-r', '--name-only', sha, '--', '.github/workflows').decode().splitlines()
    trusted = git(root, 'ls-tree', '-r', '--name-only', sha, '--', 'scripts/autonomy').decode().splitlines()
    trusted = {p for p in trusted if p.endswith(('.py', '.mjs', '.json', '.txt')) and p != POLICY}
    trusted.add('docs/autonomy/tasks/auth-workspace-landing-v1.cases.json')
    expected = set(workflows) | {'vercel.json'} | trusted
    if not workflows or set(policy['files']) != expected:
        raise PilotError('New, missing or unreviewed workflow blocks publication')
    for path, digest in policy['files'].items():
        if not re.fullmatch(r'[a-f0-9]{64}', digest): raise PilotError('Invalid build-policy digest')
        raw = source(root, sha, path)
        if hashlib.sha256(raw).hexdigest() != digest:
            raise PilotError('Build configuration changed since policy review')
        if path in workflows: guarded_jobs(raw)
        elif path == 'vercel.json' and json.dumps(decode(raw).get('git'), sort_keys=True) != json.dumps({'deploymentEnabled': {'agent/**': False}}, sort_keys=True):
            raise PilotError('Vercel generated-branch builds are not disabled')
    return hashlib.sha256(json.dumps(policy, sort_keys=True).encode()).hexdigest()


def require_build_attestation(root, sha, now=None, *, context=None):
    digest = policy_digest(root, sha)
    raw = os.environ.get('SKYCAR_GENERATED_BUILD_ATTESTATION', '')
    if not raw and os.environ.get(STANDING_VARIABLE, ''):
        # A per-run attestation, when present, always takes precedence.
        return require_standing_authorization(os.environ[STANDING_VARIABLE], digest, context, now)
    if not raw or len(raw.encode()) > 4096:
        raise PilotError('Protected live build-security attestation is required')
    value = decode(raw)
    fields = {'version', 'repository', 'source_sha', 'policy_sha256', 'reviewer',
              'verified_at_utc', 'expires_at_utc', 'external_integrations_audited'}
    owner = type(value) is dict and value.get('attestation_type') == 'owner_risk_acceptance'
    workspace_owner = owner and value.get('decision_id') == WORKSPACE_OWNER_DECISION
    if owner:
        fields |= {'attestation_type', 'independent_review', 'decision_id', 'run_id',
                   'project_id', 'task_id', 'budget_cents', 'request_fingerprint',
                   'draft_only', 'max_runs', 'checklist'}
        # Optional: explicitly authorizes a new attempt after a released failed run.
        if 'supersedes_run_id' in value:
            fields.add('supersedes_run_id')
    if (type(value) is not dict or set(value) != fields or type(value['version']) is not int
            or value['version'] != 1 or value['repository'] != REPOSITORY
            or value['source_sha'] != sha or value['policy_sha256'] != digest
            or value['external_integrations_audited'] is not (False if workspace_owner else True)
            or not isinstance(value['reviewer'], str)
            or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,38}', value['reviewer'])
            or (value['reviewer'].lower() == REPOSITORY.split('/')[0].lower()) != owner):
        raise PilotError('Build-security attestation does not match reviewed source or signer')
    if owner and (type(context) is not dict
            or set(context) != {'run_id', 'project_id', 'task_id', 'budget_cents', 'request_fingerprint'}
            or value['independent_review'] is not False
            or value['decision_id'] != (WORKSPACE_OWNER_DECISION if workspace_owner else OWNER_DECISION)
            or value['draft_only'] is not True or type(value['max_runs']) is not int or value['max_runs'] != 1
            or type(value['budget_cents']) is not int
            or not 1 <= value['budget_cents'] <= (WORKSPACE_OWNER_MAX_CENTS if workspace_owner else MAX_CENTS)
            or value['task_id'] != ('auth-workspace-landing-v1' if workspace_owner else 'technician-command-account-v1')
            or not isinstance(value['run_id'], str) or not re.fullmatch(r'[1-9][0-9]*', value['run_id'])
            or not isinstance(value['project_id'], str) or not re.fullmatch(r'proj_[A-Za-z0-9]+', value['project_id'])
            or not isinstance(value['request_fingerprint'], str)
            or not re.fullmatch(r'[a-f0-9]{64}', value['request_fingerprint'])
            or any(value[key] != expected or type(value[key]) is not type(expected)
                   for key, expected in context.items())
            or 'supersedes_run_id' in value and (not isinstance(value['supersedes_run_id'], str)
                or not re.fullmatch(r'[1-9][0-9]*', value['supersedes_run_id'])
                or value['supersedes_run_id'] == value['run_id'])
            or workspace_owner and 'supersedes_run_id' in value
            or type(value['checklist']) is not dict
            or set(value['checklist']) != (WORKSPACE_OWNER_CHECKLIST if workspace_owner else OWNER_CHECKLIST)
            or any(answer is not True for answer in value['checklist'].values())):
        raise PilotError('Owner acceptance must authorize this one draft-only pilot and completed checklist')
    try:
        verified = datetime.fromisoformat(value['verified_at_utc'])
        expires = datetime.fromisoformat(value['expires_at_utc'])
        current = datetime.now(timezone.utc) if now is None else now
        if (verified.utcoffset() != timedelta(0) or expires.utcoffset() != timedelta(0)
                or not verified <= current < expires or not timedelta(0) < expires-verified <= timedelta(hours=24)):
            raise ValueError()
    except (TypeError, ValueError, OverflowError):
        raise PilotError('Build-security attestation is expired or invalid') from None
    return digest


def owner_acceptance_marker():
    """Call only after require_build_attestation validates the protected value."""
    per_run = os.environ.get('SKYCAR_GENERATED_BUILD_ATTESTATION', '')
    if not per_run and os.environ.get(STANDING_VARIABLE, ''):
        value = decode(os.environ[STANDING_VARIABLE])
        return {'decision_id': STANDING_DECISION,
                'attestation_sha256': hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()}
    value = decode(per_run)
    if value.get('attestation_type') != 'owner_risk_acceptance':
        return None
    marker = {'decision_id': value['decision_id'],
              'attestation_sha256': hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()}
    if 'supersedes_run_id' in value:
        marker['supersedes_run_id'] = value['supersedes_run_id']
    return marker
