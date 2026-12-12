"""Manual, reviewed recovery of one proven failure before session creation.

No session client, creation, turn input, retry, refund or replay authorization.
Evidence comes from an immutable reviewed manifest and the failed GitHub run.
"""
import argparse
import base64
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re

from bounded_coding_pilot import PilotError, REPOSITORY, git
from executor_build_guard import policy_digest, decode
from executor_github import GitHub, PREFIX
from executor_ledger import Ledger

FIELDS = {'version', 'kind', 'repository', 'failed_run_id', 'failed_job_id',
    'source_sha', 'source_tree', 'source_files', 'project_id', 'task_id',
    'fingerprint', 'budget_cents', 'ledger_parent', 'owner_acceptance_sha256',
    'artifact_id', 'artifact_digest', 'approval_sha256', 'log_sha256'}
SOURCE_FILES = {'scripts/autonomy/executor_pipeline.py',
    'scripts/autonomy/bounded_coding_pilot.py', '.github/workflows/skycar-recurring-worker.yml'}


def require(ok):
    if not ok:
        raise PilotError('Reviewed pre-session recovery evidence does not match')


def manifest(root, sha, failed_run_id):
    policy_digest(root, sha)
    require(re.fullmatch(r'[1-9][0-9]*', failed_run_id or ''))
    path = 'scripts/autonomy/recovery/pre-session-' + failed_run_id + '.json'
    raw = git(root, 'show', sha + ':' + path)
    require(len(raw) <= 16000)
    value = decode(raw)
    require(type(value) is dict and set(value) == FIELDS
        and type(value['version']) is int and value['version'] == 1
        and value['kind'] == 'reviewed_billing_failure_before_session_create'
        and value['repository'] == REPOSITORY and value['failed_run_id'] == failed_run_id
        and type(value['source_files']) is dict and set(value['source_files']) == SOURCE_FILES
        and all(type(v) is str and re.fullmatch(r'[a-f0-9]{64}', v)
                for v in value['source_files'].values())
        and all(type(value[k]) is str and re.fullmatch(r'[a-f0-9]{40}', value[k])
                for k in ('source_sha', 'source_tree', 'ledger_parent'))
        and all(type(value[k]) is str and re.fullmatch(r'[a-f0-9]{64}', value[k])
                for k in ('fingerprint', 'owner_acceptance_sha256', 'approval_sha256', 'log_sha256'))
        and type(value['artifact_digest']) is str
        and re.fullmatch(r'sha256:[a-f0-9]{64}', value['artifact_digest'])
        and all(type(value[k]) is int and value[k] > 0 for k in ('artifact_id', 'failed_job_id'))
        and type(value['budget_cents']) is int and 1 <= value['budget_cents'] <= 500
        and type(value['project_id']) is str and re.fullmatch(r'proj_[A-Za-z0-9]+', value['project_id'])
        and type(value['task_id']) is str and re.fullmatch(r'[a-z0-9][a-z0-9-]{0,99}', value['task_id']))
    return value, hashlib.sha256(raw).hexdigest()


def canonical_log(raw):
    return (raw.decode('utf-8-sig').replace('\r\n', '\n').rstrip('\n') + '\n').encode()


def evidence_files(value, evidence, log):
    evidence, log = Path(evidence), Path(log)
    require(evidence.is_dir() and not evidence.is_symlink())
    items = list(evidence.rglob('*'))
    require(len(items) == 1 and items[0].name == 'approval.json'
        and items[0].parent == evidence and items[0].is_file() and not items[0].is_symlink()
        and items[0].stat().st_size <= 4096 and log.is_file() and not log.is_symlink()
        and log.stat().st_size <= 1000000)
    raw = items[0].read_bytes()
    require(hashlib.sha256(raw).hexdigest() == value['approval_sha256']
        and hashlib.sha256(canonical_log(log.read_bytes())).hexdigest() == value['log_sha256'])
    approval = decode(raw)
    require(approval == {'task': value['task_id'], 'sha': value['source_sha'],
        'project_id': value['project_id'], 'budget_cents': value['budget_cents'],
        'request_fingerprint': value['fingerprint'], 'run_id': value['failed_run_id'],
        'ledger_key': value['task_id'] + '@' + value['source_sha']})


def github_evidence(github, value):
    from executor_pipeline import require_failed_executor_run
    run = require_failed_executor_run(github, value['failed_run_id'], os.environ['GITHUB_RUN_ID'])
    require(run.get('conclusion') == 'failure' and run.get('run_attempt') == 1
        and run.get('head_sha') == value['source_sha']
        and run.get('path') == '.github/workflows/skycar-recurring-worker.yml')
    commit = github.request('GET', PREFIX + '/git/commits/' + value['source_sha'])
    require(commit.get('tree', {}).get('sha') == value['source_tree'])
    for path, digest in value['source_files'].items():
        item = github.request('GET', PREFIX + '/contents/' + path + '?ref=' + value['source_sha'])
        require(item.get('encoding') == 'base64' and type(item.get('content')) is str
                and type(item.get('size')) is int and item['size'] <= 256000)
        try:
            raw = base64.b64decode(item['content'].replace('\n', ''), validate=True)
        except Exception:
            raise PilotError('Invalid reviewed source evidence') from None
        require(len(raw) == item['size'] and hashlib.sha256(raw).hexdigest() == digest)
    jobs = github.request('GET', PREFIX + '/actions/runs/' + value['failed_run_id'] + '/jobs?per_page=100')
    require(type(jobs) is dict and jobs.get('total_count') == 4 and type(jobs.get('jobs')) is list
        and len(jobs['jobs']) == 4)
    by_name = {job.get('name'): job for job in jobs['jobs'] if type(job) is dict}
    require(set(by_name) == {'select', 'coding', 'validation', 'publisher'}
        and all(job.get('status') == 'completed' and str(job.get('run_id')) == value['failed_run_id']
                for job in by_name.values())
        and by_name['coding'].get('id') == value['failed_job_id']
        and {k: v.get('conclusion') for k, v in by_name.items()} == {
            'select': 'success', 'coding': 'failure', 'validation': 'skipped', 'publisher': 'skipped'})
    steps = by_name['coding'].get('steps')
    require(type(steps) is list and all(type(s) is dict for s in steps))
    failed = [s for s in steps if s.get('conclusion') == 'failure']
    require(len(failed) == 1 and failed[0].get('name') == 'Execute one exact standing-authorized task'
        and any(s.get('name') == 'Preserve bounded evidence even on failure'
                and s.get('conclusion') == 'success' for s in steps))
    artifacts = github.request('GET', PREFIX + '/actions/runs/' + value['failed_run_id'] + '/artifacts?per_page=100')
    require(type(artifacts) is dict and artifacts.get('total_count') == 1
            and type(artifacts.get('artifacts')) is list and len(artifacts['artifacts']) == 1)
    artifact = artifacts['artifacts'][0]
    require(artifact.get('id') == value['artifact_id'] and artifact.get('name') == 'technician-coding-evidence'
        and artifact.get('expired') is False and artifact.get('digest') == value['artifact_digest']
        and artifact.get('workflow_run', {}).get('id') == int(value['failed_run_id'])
        and artifact.get('workflow_run', {}).get('head_sha') == value['source_sha'])


def release(root, sha, project, failed_run_id, evidence, log, github, billing):
    from executor_pipeline import workflow_context
    run_id = workflow_context(sha, enabled=False)
    require(os.environ.get('SKYCAR_EXECUTOR_ENABLED') == 'false'
        and os.environ.get('GITHUB_EVENT_NAME') == 'workflow_dispatch'
        and os.environ.get('GITHUB_WORKFLOW_REF') == REPOSITORY
            + '/.github/workflows/skycar-technician-executor.yml@refs/heads/main')
    require(github.main() == sha)
    github.environment()  # Required independent reviewer; no-tap mode is NOT accepted.
    value, digest = manifest(root, sha, failed_run_id)
    require(value['project_id'] == project and failed_run_id != run_id)
    ledger = Ledger(github, project)
    parent, state = ledger.load()
    key = value['task_id'] + '@' + value['source_sha']
    entry = state['tasks'].get(key)
    require(parent == value['ledger_parent'] and state['active'] == key and type(entry) is dict
        and entry.get('phase') == 'reserved' and entry.get('run_id') == failed_run_id
        and entry.get('budget_cents') == value['budget_cents'] and entry.get('fingerprint') == value['fingerprint']
        and set(entry) == {'phase', 'run_id', 'budget_cents', 'fingerprint', 'month', 'owner_risk_acceptance'}
        and entry.get('owner_risk_acceptance') == {'decision_id': 'D-011',
            'attestation_sha256': value['owner_acceptance_sha256']})
    github_evidence(github, value)
    evidence_files(value, evidence, log)
    proof = billing.verify(project, 1, False)  # Fresh provider read; a failure keeps the lock.
    from executor_billing import validate_proof
    proof = validate_proof(proof, project, 1, require_headroom=False)
    require(github.main() == sha)
    record = {'kind': 'reviewed_pre_session_failure', 'released_by_run_id': run_id,
        'failed_run_conclusion': 'failure', 'observed_spend_cents': proof['observed_spend_cents'],
        'limit_cents': proof['limit_cents'], 'verified_at_utc': proof['verified_at_utc'],
        'proof': {'manifest_sha256': digest, 'artifact_id': value['artifact_id'],
            'artifact_digest': value['artifact_digest'], 'approval_sha256': value['approval_sha256'],
            'log_sha256': value['log_sha256'], 'failed_source_sha': value['source_sha'],
            'no_session_create_requested': True}}
    ledger.release(failed_run_id, record, expected_parent=parent)
    return {'status': 'pre_session_reservation_released_RECORD_AND_BUDGET_KEPT',
        'failed_run_id': failed_run_id, 'task': key, 'retry_authorized': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=('manifest', 'verify-evidence', 'release'))
    parser.add_argument('--root', type=Path, default=Path.cwd())
    parser.add_argument('--sha', required=True)
    parser.add_argument('--failed-run-id', required=True)
    parser.add_argument('--project-id')
    parser.add_argument('--evidence', type=Path)
    parser.add_argument('--log', type=Path)
    parser.add_argument('--github-output', type=Path)
    args = parser.parse_args()
    value, _ = manifest(args.root, args.sha, args.failed_run_id)
    if args.operation == 'manifest':
        require(args.github_output is not None)
        with args.github_output.open('a') as stream:
            stream.write(f"job_id={value['failed_job_id']}\nartifact_id={value['artifact_id']}\n")
        return
    if args.operation == 'verify-evidence':
        require(args.evidence is not None and args.log is not None)
        github_evidence(GitHub(os.environ['GH_TOKEN']), value)
        evidence_files(value, args.evidence, args.log)
        print(json.dumps({'status': 'evidence_verified_NO_RELEASE_NO_RETRY',
                          'failed_run_id': args.failed_run_id}))
        return
    require(args.project_id == value['project_id'] and args.evidence is not None and args.log is not None)
    from openai import OpenAI
    from executor_billing import ProviderBilling
    from executor_pipeline import BILLING_READ_RETRIES
    with OpenAI(admin_api_key=os.environ['SKYCAR_OPENAI_BILLING_READ_KEY'],
            organization=os.environ['SKYCAR_OPENAI_ORGANIZATION_ID'], base_url='https://api.openai.com/v1',
            max_retries=BILLING_READ_RETRIES, timeout=20) as client:
        result = release(args.root, args.sha, args.project_id, args.failed_run_id, args.evidence,
            args.log, GitHub(os.environ['GH_TOKEN']), ProviderBilling(client))
    print(json.dumps(result, sort_keys=True))


if __name__ == '__main__':
    from executor_diagnostics import safe_failure
    try:
        main()
    except Exception as exc:
        print(json.dumps({'status': 'blocked_RECONCILE_BEFORE_RETRY', 'failure': safe_failure(exc)}))
        raise SystemExit(1) from None
