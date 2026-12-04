"""Trusted external assertions over observed canary bytes; candidate Markdown is inert."""
import hashlib
import json
import uuid
from bounded_coding_pilot import PilotError
from canary_task import DOCUMENT, EXPECTED

CASES = ('exact_document', 'task_identity', 'preparation_handoff', 'draft_only_boundaries')


def challenges():
    return [{'case': case, 'nonce': uuid.uuid4().hex} for case in CASES]


def verify_responses(expected, observed):
    digest = hashlib.sha256(EXPECTED.encode()).hexdigest()
    if (type(expected) is not list or len(expected) != len(CASES)
            or tuple(x.get('case') for x in expected if type(x) is dict) != CASES
            or type(observed) is not dict or set(observed) != {'version', 'responses'}
            or type(observed['version']) is not int or observed['version'] != 1
            or type(observed['responses']) is not list
            or len(observed['responses']) != len(CASES)):
        raise PilotError('Missing canary acceptance observations')
    for challenge, response in zip(expected, observed['responses']):
        if (type(response) is not dict
                or set(response) != {'case', 'nonce', 'path', 'sha256', 'bytes'}
                or response['case'] != challenge['case'] or response['nonce'] != challenge['nonce']
                or response['path'] != DOCUMENT or response['sha256'] != digest
                or type(response['bytes']) is not int or response['bytes'] != len(EXPECTED.encode())):
            raise PilotError('Canary byte or challenge identity differs from reviewed result')
    return {'cases_passed': list(CASES),
            'responses_sha256': hashlib.sha256(json.dumps(observed, sort_keys=True).encode()).hexdigest()}
