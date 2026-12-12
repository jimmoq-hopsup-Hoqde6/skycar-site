"""D-011 standing monthly owner authorization: many draft-only runs of reviewed tasks."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import os
import unittest
from unittest.mock import patch
import test_protected_executor as fixtures
from bounded_coding_pilot import PilotError
from executor_build_guard import (STANDING_CHECKLIST, STANDING_VARIABLE, owner_acceptance_marker,
                                  policy_digest, require_build_attestation, require_standing_authorization)
from executor_ledger import reserve, validate_state

OWNER = fixtures.pilot.REPOSITORY.split('/')[0]
TECH, WORK = 'technician-command-account-v1', 'auth-workspace-landing-v1'
NOW = datetime(2099, 1, 10, 12, tzinfo=timezone.utc)


def standing(digest, **changes):
    value = {'version': 1, 'attestation_type': 'owner_standing_authorization', 'decision_id': 'D-011',
             'repository': fixtures.pilot.REPOSITORY, 'reviewer': OWNER, 'policy_sha256': digest,
             'project_id': 'proj_test', 'month': '2099-01', 'allowed_tasks': [TECH, WORK],
             'cost_control': 'provider_project_cap_only', 'max_run_cents': 200, 'draft_only': True, 'independent_review': False,
             'checklist': {k: True for k in STANDING_CHECKLIST},
             'verified_at_utc': (NOW - timedelta(days=1)).isoformat(),
             'expires_at_utc': datetime(2099, 2, 1, tzinfo=timezone.utc).isoformat()}
    value.update(changes)
    return value


def context(**changes):
    value = {'run_id': '900', 'project_id': 'proj_test', 'task_id': TECH, 'budget_cents': 150,
             'request_fingerprint': 'f' * 64}
    value.update(changes)
    return value


class StandingValidationTests(unittest.TestCase):
    DIGEST = 'd' * 64

    def check(self, value, ctx=None, now=NOW):
        return require_standing_authorization(json.dumps(value), self.DIGEST, ctx or context(), now)

    def test_valid_authorization_covers_many_runs_of_listed_tasks(self):
        for ctx in (context(), context(run_id='901', task_id=WORK, budget_cents=200,
                                       request_fingerprint='e' * 64)):
            self.assertEqual(self.check(standing(self.DIGEST), ctx), self.DIGEST)

    def test_run_outside_the_authorization_is_refused(self):
        value = standing(self.DIGEST, allowed_tasks=[TECH])
        for ctx in (context(task_id=WORK), context(budget_cents=201), context(budget_cents=0),
                    context(project_id='proj_other'), {'task_id': TECH}):
            with self.subTest(ctx=ctx), self.assertRaises(PilotError):
                self.check(value, ctx)

    def test_malformed_or_unsafe_authorizations_are_refused(self):
        bad = [{'reviewer': 'someone-else'}, {'policy_sha256': 'e' * 64}, {'decision_id': 'D-009'},
               {'attestation_type': 'owner_risk_acceptance'}, {'draft_only': False},
               {'independent_review': True}, {'cost_control': 'per_run_hard_cap'}, {'max_run_cents': 301}, {'max_run_cents': 0},
               {'allowed_tasks': []},
               {'allowed_tasks': [TECH, TECH]}, {'allowed_tasks': [TECH] * 21},
               {'checklist': {k: True for k in list(STANDING_CHECKLIST)[:-1]}},
               {'checklist': dict({k: True for k in STANDING_CHECKLIST}, draft_only_runs_understood=False)},
               {'version': 2}, {'repository': 'x/y'}, {'extra': 1}]
        for changes in bad:
            with self.subTest(changes=changes), self.assertRaises(PilotError):
                self.check(standing(self.DIGEST, **changes))

    def test_tasks_outside_the_reviewed_registry_are_refused_even_for_matching_runs(self):
        for tasks in (['unreviewed-task-v1'], [TECH, 'unreviewed-task-v1']):
            with self.subTest(tasks=tasks), self.assertRaises(PilotError):
                self.check(standing(self.DIGEST, allowed_tasks=tasks), context(task_id='unreviewed-task-v1'))

    def test_month_and_time_bounds(self):
        bad = [{'month': '2099-02'}, {'month': '2098-12'}, {'month': 'nope'},
               {'expires_at_utc': datetime(2099, 2, 1, 0, 0, 1, tzinfo=timezone.utc).isoformat()},
               {'expires_at_utc': (NOW - timedelta(seconds=1)).isoformat()},
               {'verified_at_utc': (NOW + timedelta(minutes=1)).isoformat()},
               {'verified_at_utc': (NOW - timedelta(days=40)).isoformat()},
               {'verified_at_utc': '2099-01-09T12:00:00+10:30'}]
        for changes in bad:
            with self.subTest(changes=changes), self.assertRaises(PilotError):
                self.check(standing(self.DIGEST, **changes))
        # It lapses at the month boundary even if otherwise valid.
        with self.assertRaises(PilotError):
            self.check(standing(self.DIGEST), now=datetime(2099, 2, 1, tzinfo=timezone.utc))


class StandingBuildGuardTests(unittest.TestCase):
    def setUp(self):
        self.f = fixtures.PipelineTests(); self.f.setUp(); self.addCleanup(self.f.doCleanups)
        self.digest = policy_digest(self.f.root, self.f.sha)

    def env(self, **values):
        base = {k: v for k, v in os.environ.items()
                if k not in ('SKYCAR_GENERATED_BUILD_ATTESTATION', STANDING_VARIABLE)}
        return patch.dict(os.environ, dict(base, **values), clear=True)

    def test_standing_authorization_is_used_when_no_per_run_acceptance(self):
        value = standing(self.digest)
        with self.env(**{STANDING_VARIABLE: json.dumps(value)}):
            self.assertEqual(require_build_attestation(self.f.root, self.f.sha, NOW, context=context()),
                             self.digest)
            marker = owner_acceptance_marker()
        self.assertEqual(marker['decision_id'], 'D-011')
        self.assertEqual(set(marker), {'decision_id', 'attestation_sha256'})

    def test_policy_change_invalidates_the_standing_authorization(self):
        with self.env(**{STANDING_VARIABLE: json.dumps(standing('0' * 64))}), self.assertRaises(PilotError):
            require_build_attestation(self.f.root, self.f.sha, NOW, context=context())

    def test_per_run_acceptance_takes_precedence(self):
        per_run = fixtures.build_attestation(self.f.root, self.f.sha)  # independent, no context needed
        with self.env(SKYCAR_GENERATED_BUILD_ATTESTATION=per_run,
                      **{STANDING_VARIABLE: json.dumps(standing(self.digest))}):
            require_build_attestation(self.f.root, self.f.sha)
            self.assertIsNone(owner_acceptance_marker())

    def test_missing_both_is_refused(self):
        with self.env(), self.assertRaises(PilotError):
            require_build_attestation(self.f.root, self.f.sha, NOW, context=context())


class StandingLedgerTests(unittest.TestCase):
    def empty(self):
        return {'version': 1, 'project_id': 'proj_test', 'active': None, 'months': {}, 'tasks': {}}

    def marker(self, n='1'):
        return {'decision_id': 'D-011', 'attestation_sha256': n * 64}

    def publish(self, state, key, pr):
        state['tasks'][key].update(phase='published', artifact_sha256='a' * 64, session_id='sess_x',
                                   observed_spend_cents=0, candidate_commit='c' * 40,
                                   validation_sha256='d' * 64, draft_pr=pr)
        state['active'] = None
        return validate_state(state, 'proj_test')

    def test_many_runs_under_one_authorization_within_the_ceiling(self):
        state = self.empty()
        for i, (task, sha) in enumerate(zip((TECH, WORK, 'distinct-reviewed-intent-v1'), 'abc')):
            state, key = reserve(state, 'proj_test', task, sha * 40, 'f' * 64, 150, str(i), '2099-01',
                                 self.marker())
            state = self.publish(state, key, 100 + i)
        self.assertEqual(state['months']['2099-01'], 450)
        with self.assertRaises(PilotError):  # monthly ceiling still applies
            reserve(state, 'proj_test', 'another-reviewed-intent-v1', 'd' * 40, 'f' * 64, 51, '9', '2099-01', self.marker())
        with self.assertRaises(PilotError):  # replay of the same task@sha is still impossible
            reserve(state, 'proj_test', TECH, 'a' * 40, 'f' * 64, 1, '9', '2099-01', self.marker())

    def test_consumed_intent_cannot_repeat_after_source_or_month_change(self):
        state, key = reserve(self.empty(), 'proj_test', TECH, 'a' * 40, 'f' * 64,
                             10, '1', '2099-01', self.marker())
        state = self.publish(state, key, 136)
        for month in ('2099-01', '2099-02'):
            with self.subTest(month=month), self.assertRaises(PilotError):
                reserve(state, 'proj_test', TECH, 'b' * 40, 'e' * 64,
                        10, '2', month, self.marker())

    def test_per_run_cap_and_no_supersession(self):
        with self.assertRaises(PilotError):
            reserve(self.empty(), 'proj_test', TECH, 'a' * 40, 'f' * 64, 301, '1', '2099-01', self.marker())
        with self.assertRaises(PilotError):
            reserve(self.empty(), 'proj_test', TECH, 'a' * 40, 'f' * 64, 1, '1', '2099-01',
                    dict(self.marker(), supersedes_run_id='5'))
        state, key = reserve(self.empty(), 'proj_test', TECH, 'a' * 40, 'f' * 64, 300, '1', '2099-01',
                             self.marker())
        bad = deepcopy(state); bad['tasks'][key]['budget_cents'] = 301; bad['months']['2099-01'] = 301
        with self.assertRaises(PilotError):
            validate_state(bad, 'proj_test')

    def test_one_active_lease_at_a_time(self):
        state, _ = reserve(self.empty(), 'proj_test', TECH, 'a' * 40, 'f' * 64, 10, '1', '2099-01', self.marker())
        with self.assertRaises(PilotError):
            reserve(state, 'proj_test', WORK, 'b' * 40, 'f' * 64, 10, '2', '2099-01', self.marker())


if __name__ == '__main__':
    unittest.main()
