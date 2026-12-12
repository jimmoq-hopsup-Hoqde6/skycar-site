#!/usr/bin/env python3
"""Read-only recurring admission backed by the existing executor Git ledger.

This selector never submits model input or publishes. The paid path must repeat
admission, and D-011 reserve must atomically reject logical task-ID replay. Formal
review metadata verifies the configured independent account, not human presence;
actual independent human review remains an installation/operating requirement.
"""
import argparse
import json
import os
from pathlib import Path
from urllib.parse import urlencode
import re
import sys

from bounded_coding_pilot import PilotError, REPOSITORY, git
from executor_build_guard import source, decode, STANDING_DECISION
from executor_github import GitHub, PREFIX
from executor_ledger import Ledger
import executor_tasks

CONFIG = 'scripts/autonomy/recurring-tasks.json'
TRUSTED_REVIEWERS = frozenset({'moogly88'})
HISTORICAL_INTEGRATIONS = ({'draft_pr': 136, 'integration_pr': 137},)
SHA = r'[a-f0-9]{40}'
REQUIRED_CHECKS = frozenset({
    'application', 'integration',
    'care-entry-ui (head)', 'care-entry-ui (integration)',
    'care-postgres (head)', 'care-postgres (integration)',
    'garage-database (head)', 'garage-database (integration)',
    'combined-postgres (head)', 'combined-postgres (integration)',
})
# These old generated-branch jobs preceded the reviewed head/integration matrices.
# They are not passing evidence, but their historical skipped records do not
# invalidate a later complete matrix on the same immutable accepted head.
LEGACY_GENERATED_CHECKS = frozenset({'care-entry-ui', 'care-postgres',
                                   'garage-database', 'combined-postgres'})


def require(condition, message):
    if not condition:
        raise PilotError(message)


def integrations_map(records):
    require(type(records) in (list, tuple) and len(records) <= 100,
            'Invalid reviewed integration mapping')
    result = {}
    for item in records:
        base = {'draft_pr', 'integration_pr'}
        pins = {'reviewed_candidate_commit', 'reviewed_integration_commit', 'reviewed_integration_tree'}
        require(type(item) is dict and set(item) in (base, base | pins)
                and all(type(item[k]) is int and item[k] > 0 for k in base)
                and all(type(item[k]) is str and re.fullmatch(SHA, item[k])
                        for k in pins if k in item)
                and item['draft_pr'] != item['integration_pr']
                and item['draft_pr'] not in result, 'Invalid reviewed integration mapping')
        result[item['draft_pr']] = dict(item)
    return result


def validate_config(value):
    require(type(value) is dict and set(value) == {'version', 'enabled', 'tasks', 'integrations'}
            and type(value['version']) is int and value['version'] == 1
            and type(value['enabled']) is bool and type(value['tasks']) is list
            and len(value['tasks']) <= 20, 'Invalid recurring queue configuration')
    integrations_map(value['integrations'])
    seen = set()
    for task in value['tasks']:
        require(type(task) is dict and set(task) == {'task_id', 'budget_cents', 'issue'}
                and type(task['task_id']) is str and task['task_id'] not in seen
                and re.fullmatch(r'[a-z0-9][a-z0-9-]{0,99}', task['task_id'])
                and type(task['budget_cents']) is int and 1 <= task['budget_cents'] <= 300
                and type(task['issue']) is int and task['issue'] > 0,
                'Invalid recurring task entry')
        executor_tasks.select(task['task_id'])
        require(executor_tasks.issue_number(task['task_id']) == task['issue'],
                'Recurring task issue differs from the closed registry')
        seen.add(task['task_id'])
    return value


def read_config(root, sha):
    return validate_config(decode(source(root, sha, CONFIG)))


def _formal_review(github, pull, head):
    number = pull['number']
    reviews = github.request('GET', PREFIX + '/pulls/' + str(number) + '/reviews?per_page=100')
    require(type(reviews) is list and len(reviews) < 100,
            'Review history is unavailable or exceeds the reviewed bound')
    latest = {}
    for review in reviews:
        require(type(review) is dict, 'Malformed formal review evidence')
        user = review.get('user')
        if type(user) is not dict or user.get('login', '').lower() not in TRUSTED_REVIEWERS:
            continue
        login = user['login'].lower()
        require(user.get('type') == 'User' and login != pull.get('user', {}).get('login', '').lower()
                and type(review.get('id')) is int and review['id'] > 0,
                'Independent review account is invalid')
        if login not in latest or review['id'] > latest[login]['id']:
            latest[login] = review
    require(not any(v.get('state') == 'CHANGES_REQUESTED' for v in latest.values()),
            'Independent reviewer has unresolved requested changes')
    require(any(v.get('state') == 'APPROVED' and v.get('commit_id') == head
                for v in latest.values()), 'Exact accepted head lacks independent formal approval')



def _required_checks(github, head):
    response = github.request('GET', PREFIX + '/commits/' + head + '/check-runs?per_page=100')
    require(type(response) is dict and type(response.get('total_count')) is int
            and 0 <= response['total_count'] <= 100
            and type(response.get('check_runs')) is list
            and len(response['check_runs']) == response['total_count'],
            'Accepted-head check history is incomplete or exceeds the reviewed bound')
    latest = {}
    for check in response['check_runs']:
        require(type(check) is dict, 'Malformed accepted-head check evidence')
        if type(check.get('app')) is not dict or check['app'].get('slug') != 'github-actions':
            continue
        name = check.get('name')
        require(type(name) is str and 1 <= len(name) <= 200
                and type(check.get('id')) is int and check['id'] > 0
                and check.get('head_sha') == head,
                'Accepted-head check identity differs from the reviewed source')
        if name not in latest or check['id'] > latest[name]['id']:
            latest[name] = check
    require(REQUIRED_CHECKS <= set(latest), 'Accepted head lacks required application/integration checks')
    for name, check in latest.items():
        if (name in LEGACY_GENERATED_CHECKS and check.get('status') == 'completed'
                and check.get('conclusion') == 'skipped'):
            continue
        require(check.get('status') == 'completed' and check.get('conclusion') == 'success',
                'Accepted head has a pending, skipped or failed GitHub Actions check')


# These trial tasks may use a companion PR so the full checks can run on the
# independently reviewed commit. All earlier adoptions retain their explicit pins.
TRIAL_COMPANION_TASKS = frozenset({'technician-dated-hours-guidance-v1',
                                  'customer-refresh-status-v2', 'technician-completion-photo-hint-v1'})


def _trial_integration(github, original, candidate):
    # GitHub can also close a same-head CI companion when the original merges.
    # The caller verifies the accepted original's review, checks and main ancestry.
    if original.get('merged') is True:
        return original
    number = original['number']
    branch = f'integration/agent-pr-{number}'
    query = urlencode({'state': 'closed', 'base': 'main',
                       'head': REPOSITORY.split('/')[0] + ':' + branch, 'per_page': 2})
    matches = github.request('GET', PREFIX + '/pulls?' + query)
    require(type(matches) is list and len(matches) <= 1, 'Ambiguous trial integration')
    if not matches:
        return original
    item = matches[0]
    require(type(item) is dict and type(item.get('number')) is int and item['number'] > 0
            and item['number'] != number, 'Invalid trial integration number')
    pull = github.request('GET', PREFIX + '/pulls/' + str(item['number']))
    require(type(pull) is dict and pull.get('number') == item['number']
            and pull.get('head', {}).get('ref') == branch
            and pull['head'].get('sha') == candidate
            and pull['head'].get('repo', {}).get('full_name') == REPOSITORY
            and pull.get('base', {}).get('repo', {}).get('full_name') == REPOSITORY,
            'Trial integration must preserve the exact published commit')
    _formal_review(github, original, candidate)
    return pull


def _published_integration(github, entry, main, adopted, *, task_id=None):
    original_number, candidate = entry['draft_pr'], entry['candidate_commit']
    original = github.request('GET', PREFIX + '/pulls/' + str(original_number))
    require(type(original) is dict and original.get('number') == original_number
            and original.get('head', {}).get('sha') == candidate,
            'Published draft identity differs from durable evidence')
    record = adopted.get(original_number, {})
    if not record and task_id in TRIAL_COMPANION_TASKS:
        pull = _trial_integration(github, original, candidate)
        accepted_number = pull['number']
    else:
        accepted_number = record.get('integration_pr', original_number)
        pull = (original if accepted_number == original_number else
                github.request('GET', PREFIX + '/pulls/' + str(accepted_number)))
    require(type(pull) is dict and pull.get('number') == accepted_number
            and pull.get('merged') is True and pull.get('state') == 'closed'
            and pull.get('draft') is False and pull.get('base', {}).get('ref') == 'main'
            and pull.get('head', {}).get('repo', {}).get('full_name') == REPOSITORY,
            'Previous draft has no accepted main integration')
    head, merge = pull.get('head', {}).get('sha'), pull.get('merge_commit_sha')
    require(type(head) is str and re.fullmatch(SHA, head)
            and type(merge) is str and re.fullmatch(SHA, merge), 'Invalid accepted integration identity')
    if 'reviewed_candidate_commit' in record:
        require(candidate == record['reviewed_candidate_commit']
                and head == record['reviewed_integration_commit'],
                'Adopted integration differs from the explicit reviewed pin')
    if head != candidate:
        require(accepted_number != original_number, 'Reviewed draft head changed')
        original_commit = github.request('GET', PREFIX + '/git/commits/' + candidate)
        accepted_commit = github.request('GET', PREFIX + '/git/commits/' + head)
        tree = original_commit.get('tree', {}).get('sha')
        accepted_tree = accepted_commit.get('tree', {}).get('sha')
        require(type(tree) is str and re.fullmatch(SHA, tree)
                and type(accepted_tree) is str and re.fullmatch(SHA, accepted_tree),
                'Invalid adopted candidate tree evidence')
        if 'reviewed_candidate_commit' in record:
            # A main update changes the full tree. Only this exact reviewed
            # candidate/integration/tree triple may differ; never infer equivalence.
            require(candidate == record['reviewed_candidate_commit']
                    and head == record['reviewed_integration_commit']
                    and accepted_tree == record['reviewed_integration_tree'],
                    'Adopted integration differs from the explicit reviewed pin')
        else:
            require(tree == accepted_tree,
                    'Adopted integration differs from the exact candidate tree')
    _formal_review(github, pull, head)
    _required_checks(github, head)
    comparison = github.request('GET', PREFIX + '/compare/' + merge + '...' + main)
    require(type(comparison) is dict and comparison.get('status') in ('ahead', 'identical')
            and comparison.get('base_commit', {}).get('sha') == merge
            and comparison.get('merge_base_commit', {}).get('sha') == merge,
            'Accepted integration is not an ancestor of current main')


def require_recurring_admission(github, project, task_id, *, integrations=None):
    """Recheck before claim; Ledger.reserve is still the authoritative atomic fence.

    Never initialize or edit ledger state here. Released historical reservations
    remain consumed but are not mistaken for unpublished live assignments.
    """
    executor_tasks.select(task_id)
    _, state = Ledger(github, project).load()
    require(state['active'] is None, 'An active or uncertain execution blocks recurring work')
    require(not any(key.split('@', 1)[0] == task_id for key in state['tasks']),
            'Logical task intent is permanently consumed; source or month changes do not permit replay')
    if task_id == 'customer-refresh-status-v2':
        original = state['tasks'].get(
            'customer-refresh-status-v1@00c4eb1cdc52f859fe8ef2eecc62ae5c1c407b71', {})
        release = original.get('release', {})
        require(os.environ.get('GITHUB_EVENT_NAME') == 'schedule'
                and original.get('phase') == 'released' and original.get('run_id') == '47601389467'
                and release.get('kind') == 'reviewed_pre_session_failure'
                and release.get('released_by_run_id') == '47604132109'
                and release.get('proof', {}).get('manifest_sha256') ==
                    'c2a7a1b62a174b60fc583f110b1325532c887cbb9e49a8b83c3a1085ee28a787',
                'Customer continuation requires a scheduled start and the reviewed run 17 release')
    if task_id == 'technician-completion-photo-hint-v1':
        require(any(key.partition('@')[0] == 'customer-refresh-status-v2'
                    and entry['phase'] == 'published' for key, entry in state['tasks'].items()),
                'Technician handoff requires the published customer continuation')
    main = github.main()
    require(type(main) is str and re.fullmatch(SHA, main), 'Invalid current main')
    adopted = integrations_map(HISTORICAL_INTEGRATIONS if integrations is None else integrations)
    for key, entry in state['tasks'].items():
        if entry['phase'] == 'published':
            _published_integration(github, entry, main, adopted, task_id=key.partition('@')[0])
        elif entry['phase'] != 'released':
            raise PilotError('Unresolved execution blocks recurring work')
    return state


def _idle(reason):
    return {'ready': False, 'reason': reason}


def select_recurring(root, sha, project_id, github, run_id):
    config = read_config(root, sha)
    if not config['enabled']:
        return _idle('queue_disabled')
    if os.environ.get('SKYCAR_EXECUTOR_ENABLED') != 'true' or os.environ.get('SKYCAR_UNATTENDED_ENABLED') != 'true':
        return _idle('stop_switch')
    require(os.environ.get('GITHUB_REPOSITORY') == REPOSITORY
            and os.environ.get('GITHUB_EVENT_NAME') in ('schedule', 'workflow_dispatch')
            and os.environ.get('GITHUB_REF') == 'refs/heads/main'
            and os.environ.get('GITHUB_SHA') == sha
            and os.environ.get('GITHUB_RUN_ATTEMPT') == '1'
            and type(run_id) is str and re.fullmatch(r'[1-9][0-9]*', run_id)
            and os.environ.get('GITHUB_RUN_ID') == run_id
            and git(root, 'rev-parse', 'HEAD').decode().strip() == sha,
            'Recurring workflow context or first-attempt gate blocked')
    require(github is not None and github.main() == sha, 'Recurring source is not current protected main')
    require(not os.environ.get('SKYCAR_GENERATED_BUILD_ATTESTATION', ''),
            'Per-run acceptance must be explicitly cleared before recurring execution')
    _, state = Ledger(github, project_id).load()
    require(state['active'] is None, 'An active or uncertain execution blocks recurring work')
    consumed = {key.split('@', 1)[0] for key in state['tasks']}
    task = next((t for t in config['tasks'] if t['task_id'] not in consumed), None)
    if task is None:
        return _idle('no_unconsumed_registered_task')
    from executor_pipeline import prepare
    from executor_unattended import require_execution_environment
    _, _, fingerprint = prepare(root, sha, task['task_id'], project_id, task['budget_cents'])
    context = {'run_id': run_id, 'project_id': project_id, 'task_id': task['task_id'],
               'budget_cents': task['budget_cents'], 'request_fingerprint': fingerprint}
    marker = require_execution_environment(github, root, sha, context)
    require(type(marker) is dict and marker.get('decision_id') == STANDING_DECISION,
            'Recurring execution requires current standing owner authorization')
    executor_tasks.approved_issue(github.request('GET', PREFIX + '/issues/' + str(task['issue'])), task['task_id'])
    require_recurring_admission(github, project_id, task['task_id'], integrations=config['integrations'])
    require(github.main() == sha, 'Main changed during recurring selection')
    return {'ready': True, 'reason': 'reviewed_task_ready', 'task': task['task_id'], 'sha': sha,
            'fingerprint': fingerprint, 'budget_cents': task['budget_cents'], 'project_id': project_id}


def write_outputs(path, result):
    values = {'ready': str(result['ready']).lower(), 'reason': result['reason']}
    if result['ready']:
        values.update({k: str(result[k]) for k in ('task', 'sha', 'fingerprint', 'budget_cents', 'project_id')})
    require(all(re.fullmatch(r'[A-Za-z0-9_-]+', v) for v in values.values()), 'Unsafe workflow output')
    with Path(path).open('a', encoding='utf-8') as stream:
        stream.write(''.join(k + '=' + v + '\n' for k, v in values.items()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=('select',))
    parser.add_argument('--root', type=Path, default=Path.cwd())
    parser.add_argument('--sha', required=True)
    parser.add_argument('--project-id', required=True)
    parser.add_argument('--github-output', type=Path)
    args = parser.parse_args()
    try:
        token = os.environ.get('GH_TOKEN')
        result = select_recurring(args.root, args.sha, args.project_id,
                                 GitHub(token) if token else None, os.environ.get('GITHUB_RUN_ID', ''))
        if args.github_output:
            write_outputs(args.github_output, result)
        print(json.dumps(result, sort_keys=True))
        return 0
    except (PilotError, OSError, ValueError):
        print(json.dumps({'ready': False, 'status': 'blocked', 'reason': 'recurring_admission_failed'}))
        return 2


if __name__ == '__main__':
    sys.exit(main())
