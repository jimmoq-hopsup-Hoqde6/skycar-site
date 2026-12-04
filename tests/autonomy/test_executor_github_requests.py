"""Exercise the real client route boundary without network access or credentials."""
from io import BytesIO
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/autonomy'))
from bounded_coding_pilot import PilotError
from executor_github import GitHub, PREFIX


class ReadTransport:
    def __init__(self):
        self.calls = []

    def open(self, request, timeout):
        self.calls.append((request.get_method(), request.full_url))
        return BytesIO(b'{"status":"ahead"}')


class GitHubRequestBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.client = GitHub('test-credential')
        self.transport = ReadTransport()
        self.client._opener = self.transport
        self.path = PREFIX + '/compare/' + 'a' * 40 + '...' + 'b' * 40

    def test_exact_immutable_comparison_reaches_read_transport(self):
        self.assertEqual(self.client.request('GET', self.path), {'status': 'ahead'})
        self.assertEqual(self.transport.calls, [('GET', 'https://api.github.com' + self.path)])

    def test_comparison_rejects_aliases_encoding_traversal_queries_and_bad_shas(self):
        suffixes = ['main...main', 'a' * 39 + '...' + 'b' * 40,
            'A' * 40 + '...' + 'b' * 40, 'a' * 40 + '..' + 'b' * 40,
            'a' * 40 + '....' + 'b' * 40, 'a' * 40 + '%2e%2e%2e' + 'b' * 40,
            'a' * 40 + '...' + 'b' * 40 + '/..',
            'a' * 40 + '...' + 'b' * 40 + '?per_page=100',
            'a' * 40 + '...' + 'b' * 40 + '#fragment',
            'a' * 40 + '...' + 'b' * 40 + '\n']
        for suffix in suffixes:
            with self.subTest(suffix=suffix), self.assertRaises(PilotError):
                self.client.request('GET', PREFIX + '/compare/' + suffix)
        self.assertEqual(self.transport.calls, [])

    def test_comparison_never_allows_writes_or_get_bodies(self):
        for method, body in [('POST', None), ('PATCH', None), ('DELETE', None), ('GET', {})]:
            with self.subTest(method=method, body=body), self.assertRaises(PilotError):
                self.client.request(method, self.path, body)
        self.assertEqual(self.transport.calls, [])

    def test_other_routes_still_reject_traversal_and_foreign_repositories(self):
        for path in [PREFIX + '/branches/../main', PREFIX + '/../other',
                     '/repos/foreign/repo/compare/' + 'a' * 40 + '...' + 'b' * 40]:
            with self.subTest(path=path), self.assertRaises(PilotError):
                self.client.request('GET', path)
        self.assertEqual(self.transport.calls, [])
        self.client.request('GET', PREFIX + '/branches/main')
        self.assertEqual(len(self.transport.calls), 1)


if __name__ == '__main__':
    unittest.main()
