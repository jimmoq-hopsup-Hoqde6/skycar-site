"""Credential-free mode boundary tests; no approval/settings or paid API changes."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/autonomy'))
from bounded_coding_pilot import PilotError, REPOSITORY
from executor_build_guard import STANDING_CHECKLIST, STANDING_VARIABLE
from executor_github import GitHub, PREFIX
from executor_unattended import require_execution_environment

NOW = datetime(2099, 1, 10, 12, tzinfo=timezone.utc)
SHA, DIGEST = 'a' * 40, 'd' * 64
TASK = 'technician-command-account-v1'


def standing(**changes):
    value = {'version': 1, 'attestation_type': 'owner_standing_authorization',
        'decision_id': 'D-011', 'repository': REPOSITORY,
        'reviewer': REPOSITORY.split('/')[0], 'policy_sha256': DIGEST,
        'project_id': 'proj_test', 'month': '2099-01', 'allowed_tasks': [TASK],
        'cost_control': 'provider_project_cap_only', 'max_run_cents': 200, 'draft_only': True, 'independent_review': False,
        'checklist': {k: True for k in STANDING_CHECKLIST},
        'verified_at_utc': (NOW - timedelta(days=1)).isoformat(),
        'expires_at_utc': datetime(2099, 2, 1, tzinfo=timezone.utc).isoformat()}
    value.update(changes)
    return json.dumps(value)


def context(**changes):
    value = {'run_id': '123', 'project_id': 'proj_test', 'task_id': TASK,
             'budget_cents': 150, 'request_fingerprint': 'f' * 64}
    value.update(changes)
    return value


class EnvironmentGitHub(GitHub):
    def __init__(self, reviewers=False):
        self.calls = []
        self.env = {'name': 'skycar-agent-pilot', 'can_admins_bypass': False,
            'protection_rules': ([{'type': 'required_reviewers', 'reviewers': [
                {'reviewer': {'login': 'owner'}}]}] if reviewers else []),
            'deployment_branch_policy': {'protected_branches': False, 'custom_branch_policies': True}}
        self.branches = {'total_count': 1, 'branch_policies': [{'name': 'main', 'type': 'branch'}]}

    def request(self, method, path, body=None):
        self.calls.append((method, path))
        if path == PREFIX + '/environments/skycar-agent-pilot':
            return deepcopy(self.env)
        if path == PREFIX + '/environments/skycar-agent-pilot/deployment-branch-policies':
            return deepcopy(self.branches)
        raise AssertionError('Unexpected request')


class UnattendedEnvironmentTests(unittest.TestCase):
    def env(self, **changes):
        return patch.dict(os.environ, changes, clear=True)

    def check(self, gh, ctx=None):
        # The actual build-policy byte/hash binding is covered by standing/source
        # guard tests. Here a fixed digest isolates mode selection, while all real
        # standing authorization fields and expiry checks still execute.
        with patch('executor_build_guard.policy_digest', return_value=DIGEST):
            return require_execution_environment(gh, Path('.'), SHA, ctx or context(), now=NOW)

    def test_valid_standing_and_explicit_flag_allow_no_tap_environment(self):
        gh = EnvironmentGitHub()
        with self.env(SKYCAR_UNATTENDED_ENABLED='true', **{STANDING_VARIABLE: standing()}):
            self.assertEqual(self.check(gh)['decision_id'], 'D-011')
        self.assertEqual(len(gh.calls), 2)

    def test_flag_alone_never_authorizes_or_reads_environment(self):
        gh = EnvironmentGitHub()
        with self.env(SKYCAR_UNATTENDED_ENABLED='true'), self.assertRaises(PilotError):
            self.check(gh)
        self.assertEqual(gh.calls, [])

    def test_live_github_branch_policy_rule_allows_only_main(self):
        gh = EnvironmentGitHub()
        gh.env['protection_rules'] = [{'id': 71933452,
            'node_id': 'GA_kwDOOfcy984ESZ4M', 'type': 'branch_policy'}]
        with self.env(SKYCAR_UNATTENDED_ENABLED='true', **{STANDING_VARIABLE: standing()}):
            self.assertEqual(self.check(gh)['decision_id'], 'D-011')
        self.assertEqual(len(gh.calls), 2)
        for branches in ([], [{'name': 'agent/*', 'type': 'branch'}],
                        [{'name': 'main', 'type': 'tag'}],
                        [{'name': 'main', 'type': 'branch'}, {'name': 'other', 'type': 'branch'}]):
            gh.branches = {'total_count': len(branches), 'branch_policies': branches}
            with self.subTest(branches=branches), self.assertRaises(PilotError):
                gh.environment(unattended=True)

    def test_branch_policy_never_hides_an_approval_or_unknown_rule(self):
        branch = {'type': 'branch_policy'}
        for extra in ({'type': 'required_reviewers', 'reviewers': []},
                      {'type': 'wait_timer', 'wait_timer': 1}, {'type': 'custom'},
                      {}, None, branch):
            gh = EnvironmentGitHub()
            gh.env['protection_rules'] = [branch, extra]
            with self.subTest(extra=extra), self.assertRaises(PilotError):
                gh.environment(unattended=True)

    def test_invalid_standing_rejected_before_environment(self):
        changes = [{'reviewer': 'someone-else'}, {'policy_sha256': 'e' * 64},
            {'month': '2099-02'}, {'allowed_tasks': ['unreviewed-task-v1']},
            {'draft_only': False}, {'max_run_cents': 149},
            {'expires_at_utc': (NOW - timedelta(seconds=1)).isoformat()}]
        for values in changes:
            gh = EnvironmentGitHub()
            with self.subTest(values=values), self.env(SKYCAR_UNATTENDED_ENABLED='true',
                    **{STANDING_VARIABLE: standing(**values)}), self.assertRaises(PilotError):
                self.check(gh)
            self.assertEqual(gh.calls, [])

    def test_context_task_project_or_budget_mismatch_cannot_remove_tap(self):
        for ctx in (context(task_id='auth-workspace-landing-v1'), context(project_id='proj_other'),
                    context(budget_cents=201), context(budget_cents=True)):
            gh = EnvironmentGitHub()
            with self.subTest(ctx=ctx), self.env(SKYCAR_UNATTENDED_ENABLED='true',
                    **{STANDING_VARIABLE: standing()}), self.assertRaises(PilotError):
                self.check(gh, ctx)
            self.assertEqual(gh.calls, [])

    def test_default_or_false_mode_still_requires_reviewers(self):
        for flag in ('', 'false'):
            with self.subTest(flag=flag), self.env(SKYCAR_UNATTENDED_ENABLED=flag,
                    **{STANDING_VARIABLE: standing()}):
                self.assertEqual(self.check(EnvironmentGitHub(reviewers=True))['decision_id'], 'D-011')
                with self.assertRaises(PilotError):
                    self.check(EnvironmentGitHub())

    def test_stale_per_run_value_prevents_standing_fallback(self):
        gh = EnvironmentGitHub()
        with self.env(SKYCAR_UNATTENDED_ENABLED='true', SKYCAR_GENERATED_BUILD_ATTESTATION='{}',
                **{STANDING_VARIABLE: standing()}), self.assertRaises(PilotError):
            self.check(gh)
        self.assertEqual(gh.calls, [])

    def test_valid_per_run_attestation_remains_manual_even_with_flag(self):
        attestation = {'version': 1, 'repository': REPOSITORY, 'source_sha': SHA,
            'policy_sha256': DIGEST, 'reviewer': 'moogly88', 'external_integrations_audited': True,
            'verified_at_utc': (NOW - timedelta(hours=1)).isoformat(),
            'expires_at_utc': (NOW + timedelta(hours=1)).isoformat()}
        with self.env(SKYCAR_UNATTENDED_ENABLED='true',
                SKYCAR_GENERATED_BUILD_ATTESTATION=json.dumps(attestation),
                **{STANDING_VARIABLE: standing()}):
            self.assertIsNone(self.check(EnvironmentGitHub(reviewers=True)))
            with self.assertRaises(PilotError):
                self.check(EnvironmentGitHub())

    def test_no_tap_rejects_reviewer_timer_unknown_or_malformed_rules(self):
        rules = [[{'type': 'required_reviewers', 'reviewers': []}],
            [{'type': 'required_reviewers', 'reviewers': [{'reviewer': {'login': 'owner'}}]}],
            [{'type': 'wait_timer', 'wait_timer': 1}], [{'type': 'custom'}], None, {}]
        for value in rules:
            gh = EnvironmentGitHub(); gh.env['protection_rules'] = value
            with self.subTest(rules=value), self.assertRaises(PilotError):
                gh.environment(unattended=True)

    def test_no_tap_preserves_name_admin_and_main_branch_restrictions(self):
        changes = [{'name': 'other'}, {'can_admins_bypass': True},
            {'deployment_branch_policy': {'protected_branches': True, 'custom_branch_policies': True}},
            {'deployment_branch_policy': {'custom_branch_policies': True}}]
        for value in changes:
            gh = EnvironmentGitHub(); gh.env.update(value)
            with self.subTest(value=value), self.assertRaises(PilotError):
                gh.environment(unattended=True)
        gh = EnvironmentGitHub(); del gh.env['protection_rules']
        with self.assertRaises(PilotError):
            gh.environment(unattended=True)
        for policies in ([{'name': 'main', 'type': 'tag'}],
                         [{'name': 'agent/*', 'type': 'branch'}],
                         [{'name': 'main', 'type': 'branch'}, {'name': 'other', 'type': 'branch'}]):
            gh = EnvironmentGitHub(); gh.branches = {'total_count': len(policies), 'branch_policies': policies}
            with self.subTest(policies=policies), self.assertRaises(PilotError):
                gh.environment(unattended=True)

    def test_recovery_and_diagnostics_without_helper_never_relax_reviewers(self):
        with self.env(SKYCAR_UNATTENDED_ENABLED='true', **{STANDING_VARIABLE: standing()}):
            with self.assertRaises(PilotError):
                EnvironmentGitHub().environment()
            EnvironmentGitHub(reviewers=True).environment()

    def test_invalid_flag_and_mode_types_are_rejected(self):
        for value in ('TRUE', '1', 'yes'):
            with self.env(SKYCAR_UNATTENDED_ENABLED=value, **{STANDING_VARIABLE: standing()}), \
                    self.assertRaises(PilotError):
                self.check(EnvironmentGitHub())
        for value in (1, None, 'true'):
            with self.assertRaises(PilotError):
                EnvironmentGitHub().environment(unattended=value)


if __name__ == '__main__':
    unittest.main()
