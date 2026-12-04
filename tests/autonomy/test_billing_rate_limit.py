"""Only the read-only Costs call receives a single paced retry."""
from types import SimpleNamespace as NS
import unittest
from unittest.mock import Mock, patch
from executor_billing import ProviderBilling


def failure(status=429, retry_after=None):
    exc = RuntimeError('untrusted response must never be printed')
    exc.status_code = status
    exc.response = NS(headers={} if retry_after is None else {'retry-after': retry_after})
    return exc


class BillingRateLimitTests(unittest.TestCase):
    def setUp(self):
        self.costs = Mock()
        self.billing = ProviderBilling(NS(admin=NS(organization=NS(usage=NS(costs=self.costs)))))

    def test_one_429_waits_before_identical_read_without_synthesizing_proof(self):
        result = object(); self.costs.side_effect = [failure(), result]
        with patch('executor_billing.time.sleep') as wait:
            self.assertIs(self.billing._paced_costs(lambda: self.costs(start_time=1, end_time=2)), result)
        wait.assert_called_once_with(60)
        self.assertEqual(self.costs.call_count, 2)
        self.assertEqual(self.costs.call_args_list[0], self.costs.call_args_list[1])

    def test_second_429_propagates_without_a_retry_loop(self):
        self.costs.side_effect = [failure(), failure()]
        with patch('executor_billing.time.sleep') as wait, self.assertRaises(RuntimeError):
            self.billing._paced_costs(self.costs)
        wait.assert_called_once_with(60); self.assertEqual(self.costs.call_count, 2)

    def test_long_invalid_or_other_failure_does_not_retry(self):
        for exc in [failure(403), failure(500), failure(429, '120'), failure(429, 'bad'),
                    failure(429, 'nan'), failure(429, '-1')]:
            self.costs.reset_mock(); self.costs.side_effect = exc
            with patch('executor_billing.time.sleep') as wait, self.assertRaises(RuntimeError):
                self.billing._paced_costs(self.costs)
            wait.assert_not_called(); self.costs.assert_called_once()

    def test_cooldown_restarts_pagination_and_refreshes_rolling_end_time(self):
        from datetime import datetime, timezone, timedelta
        from decimal import Decimal
        first = datetime(2099, 1, 1, tzinfo=timezone.utc)
        now = [first]
        clock = Mock(); clock.now.side_effect = lambda *a: now[0]
        seen = []
        def snapshot(project, start, end):
            seen.append(end)
            if len(seen) == 1: raise failure()
            return Decimal('0.01')
        def cooldown(seconds): now[0] += timedelta(seconds=seconds)
        with patch('executor_billing.datetime', clock), \
                patch.object(self.billing, '_costs_once', side_effect=snapshot), \
                patch('executor_billing.time.sleep', side_effect=cooldown):
            total, costs_at = self.billing._costs('proj_test', 1, 2, rolling=True)
            self.assertEqual(total, Decimal('0.01'))
            self.assertEqual(costs_at, first + timedelta(seconds=60))
        self.assertEqual(seen[1] - seen[0], 60)

    def test_fixed_settlement_window_stays_fixed_across_cooldown(self):
        self.billing._costs_once = Mock(side_effect=[failure(), 0])
        with patch('executor_billing.time.sleep'):
            self.assertEqual(self.billing._costs('proj_test', 1, 2), 0)
        self.assertEqual(self.billing._costs_once.call_args_list[0],
                         self.billing._costs_once.call_args_list[1])

    def test_slow_followup_project_reads_do_not_relabel_old_costs_as_fresh(self):
        from datetime import datetime, timezone, timedelta
        from decimal import Decimal
        from bounded_coding_pilot import PilotError
        old = datetime.now(timezone.utc) - timedelta(seconds=31)
        projects = NS(retrieve=Mock(return_value=NS(id='proj_test', status='active')),
            spend_limit=NS(retrieve=Mock(return_value=NS(object='project.spend_limit',
                currency='USD', interval='month', threshold_amount=500,
                enforcement=NS(status='inactive')))))
        self.billing.client.admin.organization.projects = projects
        with self.assertRaises(PilotError):
            self.billing._proof('proj_test', 1, True, Decimal('0'), verified_at=old)

    def test_partial_pagination_is_discarded_when_the_snapshot_restarts(self):
        from decimal import Decimal
        def page(amount, more, cursor=None):
            return NS(data=[NS(results=[NS(object='organization.costs.result', project_id='proj_test',
                amount=NS(currency='usd', value=amount))])], has_more=more, next_page=cursor)
        self.costs.side_effect = [page(100, True, 'old'), failure(),
                                 page(3, True, 'new'), page(4, False)]
        with patch('executor_billing.time.sleep'):
            self.assertEqual(self.billing._costs('proj_test', 1, 2), Decimal('7'))
        self.assertNotIn('page', self.costs.call_args_list[2].kwargs)
        self.assertEqual(self.costs.call_args_list[3].kwargs['page'], 'new')


if __name__ == '__main__': unittest.main()
