"""Trusted workspace assertions; never import candidate JavaScript in the controller."""
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import uuid
from bounded_coding_pilot import PilotError

INVENTORY = json.loads((Path(__file__).resolve().parents[2] /
    'docs/autonomy/tasks/auth-workspace-landing-v1.cases.json').read_text())
EXTRA = ('absent_null', 'absent_empty', 'reversed_roles', 'session_error', 'session_throw',
         'session_missing', 'session_invalid', 'session_mismatch', 'role_error', 'role_throw',
         'foreign_row', 'null_row', 'missing_role', 'rows_not_array', 'too_many_rows',
         'sign_in_rejected', 'explicit_with_role_failure')
GROUPS = ('default_cases', 'invalid_role_cases', 'explicit_return_cases', 'rejected_return_cases')
CASES = tuple(group + ':' + row['id'] for group in GROUPS for row in INVENTORY[group]) + EXTRA


def challenges():
    result = []
    for group in GROUPS:
        for row in INVENTORY[group]:
            item = {'case':group + ':' + row['id'], 'roles':['customer'], 'status':200,
                    'destination':row.get('destination'), **deepcopy(row)}
            if group == 'invalid_role_cases': item['status'] = 503
            if group == 'rejected_return_cases': item['status'] = 400
            result.append(item)
    for case in EXTRA:
        item = {'case':case, 'roles':['customer'], 'status':200, 'destination':'/garage'}
        if case == 'absent_null': item['next'] = None
        elif case == 'absent_empty': item['next'] = ''
        elif case == 'reversed_roles': item.update(roles=['admin','technician','customer'],destination='/operations/care')
        elif case == 'explicit_with_role_failure': item.update(next='/garage/jobs',destination='/garage/jobs')
        elif case == 'sign_in_rejected': item['status'] = 401
        else: item['status'] = 503
        result.append(item)
    for item in result:
        item.update(nonce=uuid.uuid4().hex, user=str(uuid.uuid4()), other=str(uuid.uuid4()))
    return result


def expected_calls(item):
    if item['status'] == 400: return []
    calls = [['signIn']]
    if item.get('next') not in (None, '') or item['case'] == 'sign_in_rejected': return calls
    calls += [['getUser']]
    if item['case'].startswith('session_'): return calls
    return calls + [['from','user_roles'], ['select','user_id,role'], ['eq','user_id',item['user']]]


def verify_responses(expected, observed):
    if (type(observed) is not dict or set(observed) != {'version','responses'}
            or type(observed['version']) is not int or observed['version'] != 1
            or type(observed['responses']) is not list or len(observed['responses']) != len(CASES)
            or tuple(x['case'] for x in expected) != CASES):
        raise PilotError('Missing workspace acceptance responses')
    for item, response in zip(expected, observed['responses']):
        if (type(response) is not dict or set(response) != {'case','nonce','calls','status','headers','body'}
                or response['case'] != item['case'] or response['nonce'] != item['nonce']
                or type(response['status']) is not int or response['status'] != item['status']
                or response['calls'] != expected_calls(item)
                or response['headers'] != {'cache':'private, no-store','vary':'Cookie' if item['status'] == 200 else None}
                or type(response['body']) is not dict):
            raise PilotError('Workspace acceptance identity, authority or response failed')
        body = response['body']
        if item['status'] == 200:
            if set(body) != {'data','meta'} or body['data'] != {'redirectTo':item['destination']}:
                raise PilotError('Workspace destination differs from reviewed contract')
        else:
            code = {400:'VALIDATION_FAILED',401:'INVALID_CREDENTIALS',503:'AUTH_UNAVAILABLE'}[item['status']]
            if (set(body) != {'error','meta'} or type(body['error']) is not dict
                    or body['error'].get('code') != code
                    or body['error'].get('retryable') != (item['status'] == 503)):
                raise PilotError('Workspace failure did not fail closed')
        if 'SENSITIVE-PROVIDER-DETAIL' in json.dumps(body):
            raise PilotError('Workspace error exposed provider details')
    return {'cases_passed':list(CASES),
            'responses_sha256':hashlib.sha256(json.dumps(observed,sort_keys=True).encode()).hexdigest()}
