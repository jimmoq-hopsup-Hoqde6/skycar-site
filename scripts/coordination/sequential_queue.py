"""Local durable preparation queue; NOT an installed coding or publication service.

The trusted host must validate real review, current source, provider limits and
the existing executor ledger. Caller-supplied review/cleanup evidence here is a
record, not proof of human identity or remote effects. No network calls or paid
execution exist in this module. Use one local filesystem with SQLite locking;
network filesystems and distributed SQLite replicas are not supported.
"""
from contextlib import contextmanager
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import uuid


class QueueError(ValueError):
    pass


def _require(condition, message):
    if not condition:
        raise QueueError(message)


def _integer(value, minimum=0):
    return type(value) is int and value >= minimum


def _digest(value):
    return hashlib.sha256(_json(value).encode()).hexdigest()


def _json(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False)


def _decode(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            _require(key not in result, 'Duplicate durable JSON key')
            result[key] = value
        return result
    try:
        return json.loads(raw, object_pairs_hook=unique)
    except (ValueError, TypeError) as exc:
        raise QueueError('Invalid durable JSON') from exc


def _publication_evidence(value):
    _require(type(value) is dict and set(value) == {
        'pr_number', 'commit_sha', 'artifact_sha256', 'cleanup_confirmed', 'now'},
        'Invalid durable publication evidence')
    _require(_integer(value['pr_number'], 1) and value['cleanup_confirmed'] is True
        and _integer(value['now']) and type(value['commit_sha']) is str
        and re.fullmatch(r'[a-f0-9]{40}', value['commit_sha'])
        and type(value['artifact_sha256']) is str
        and re.fullmatch(r'[a-f0-9]{64}', value['artifact_sha256']),
        'Invalid durable publication fields')


def validate_manifest(manifest):
    fields = {'version', 'batch_id', 'repository', 'project_id', 'review_evidence',
              'expires_at', 'cap_cents', 'prior_reserved_cents', 'tasks'}
    _require(type(manifest) is dict and set(manifest) == fields, 'Invalid batch fields')
    _require(type(manifest['version']) is int and manifest['version'] == 1, 'Invalid version')
    for key, pattern in [('batch_id', r'[a-z0-9][a-z0-9-]{0,79}'),
                         ('repository', r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+'),
                         ('project_id', r'proj_[A-Za-z0-9]+'),
                         ('review_evidence', r'[a-f0-9]{64}')]:
        _require(type(manifest[key]) is str and re.fullmatch(pattern, manifest[key]), 'Invalid ' + key)
    _require(_integer(manifest['expires_at'], 1), 'Invalid expiry')
    _require(_integer(manifest['cap_cents'], 1) and manifest['cap_cents'] <= 100_000,
             'Invalid proposed cap')
    _require(_integer(manifest['prior_reserved_cents'])
             and manifest['prior_reserved_cents'] <= manifest['cap_cents'], 'Invalid prior reservations')
    tasks = manifest['tasks']
    _require(type(tasks) is list and 1 <= len(tasks) <= 100, 'Invalid task list')
    ids = set()
    for task in tasks:
        _require(type(task) is dict and set(task) == {'task_id', 'source_sha', 'fingerprint', 'budget_cents'},
                 'Invalid task fields')
        for key, pattern in [('task_id', r'[a-z0-9][a-z0-9-]{0,99}'),
                             ('source_sha', r'[a-f0-9]{40}'), ('fingerprint', r'[a-f0-9]{64}')]:
            _require(type(task[key]) is str and re.fullmatch(pattern, task[key]), 'Invalid task ' + key)
        _require(task['task_id'] not in ids, 'Duplicate task identity')
        ids.add(task['task_id'])
        _require(_integer(task['budget_cents'], 1) and task['budget_cents'] <= manifest['cap_cents'],
                 'Invalid task budget')
    _require(manifest['prior_reserved_cents'] + sum(t['budget_cents'] for t in tasks)
             <= manifest['cap_cents'], 'Batch exceeds conservative reservation cap')
    return manifest


def initialize(path, manifest, *, now):
    """Explicit one-time initialization. No overwrite/reset or implicit recovery."""
    validate_manifest(manifest)
    _require(_integer(now) and now < manifest['expires_at'], 'Batch expired or clock invalid')
    path = Path(path)
    try:
        # Exclusive creation protects the database and its initialization history.
        descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError as exc:
        raise QueueError('Queue already exists; never reset it') from exc
    os.close(descriptor)
    with sqlite3.connect(path) as db:
        db.executescript('''
          PRAGMA synchronous=FULL;
          CREATE TABLE control (id INTEGER PRIMARY KEY CHECK(id=1), manifest TEXT NOT NULL,
            digest TEXT NOT NULL, stopped INTEGER NOT NULL CHECK(stopped IN(0,1)));
          CREATE TABLE jobs (position INTEGER PRIMARY KEY, task_id TEXT UNIQUE NOT NULL,
            state TEXT NOT NULL CHECK(state IN('queued','claimed','draft','integrated','blocked')),
            worker TEXT, token TEXT UNIQUE, evidence TEXT);
          CREATE TABLE events (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL);
          CREATE TRIGGER immutable_manifest BEFORE UPDATE OF manifest,digest ON control
            BEGIN SELECT RAISE(ABORT,'immutable manifest'); END;
          CREATE TRIGGER retain_control BEFORE DELETE ON control
            BEGIN SELECT RAISE(ABORT,'retain history'); END;
          CREATE TRIGGER retain_jobs BEFORE DELETE ON jobs
            BEGIN SELECT RAISE(ABORT,'retain history'); END;
          CREATE TRIGGER immutable_job_identity BEFORE UPDATE OF position,task_id ON jobs
            BEGIN SELECT RAISE(ABORT,'immutable task identity'); END;
          CREATE TRIGGER immutable_reservation BEFORE UPDATE OF worker,token ON jobs
            WHEN OLD.state!='queued'
            BEGIN SELECT RAISE(ABORT,'immutable reservation'); END;
          CREATE TRIGGER legal_job_transition BEFORE UPDATE OF state,evidence ON jobs
            WHEN NOT ((OLD.state='queued' AND NEW.state='claimed')
              OR (OLD.state='claimed' AND NEW.state IN('draft','blocked'))
              OR (OLD.state='draft' AND NEW.state='integrated'))
            BEGIN SELECT RAISE(ABORT,'immutable outcome or invalid transition'); END;
          CREATE TRIGGER immutable_events_update BEFORE UPDATE ON events
            BEGIN SELECT RAISE(ABORT,'immutable events'); END;
          CREATE TRIGGER immutable_events_delete BEFORE DELETE ON events
            BEGIN SELECT RAISE(ABORT,'retain history'); END;
        ''')
        db.execute('INSERT INTO control VALUES(1,?,?,1)', (_json(manifest), _digest(manifest)))
        db.executemany('INSERT INTO jobs(position,task_id,state) VALUES(?,?,\'queued\')',
                       enumerate(t['task_id'] for t in manifest['tasks']))
        db.execute('INSERT INTO events(kind,payload) VALUES(?,?)', ('initialized', _json({'now': now})))
    return Queue(path)


class Queue:
    def __init__(self, path):
        self.path = Path(path).resolve()
        _require(self.path.is_file(), 'Queue missing; initialize explicitly')
        with self._transaction() as db:
            self._read(db)

    @contextmanager
    def _transaction(self):
        db = None
        try:
            db = sqlite3.connect(self.path.as_uri() + '?mode=rw', uri=True, timeout=5)
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA synchronous=FULL')
            db.execute('BEGIN IMMEDIATE')
            try:
                yield db
                db.commit()
            except BaseException:
                db.rollback()
                raise
        except sqlite3.Error as exc:
            raise QueueError('Durable queue unavailable or corrupt; do not reset or retry paid work') from exc
        finally:
            if db is not None:
                db.close()

    def _read(self, db):
        control = db.execute('SELECT * FROM control').fetchall()
        _require(len(control) == 1 and control[0]['id'] == 1, 'Invalid control record')
        control = control[0]
        try:
            manifest = validate_manifest(_decode(control['manifest']))
        except (ValueError, TypeError) as exc:
            raise QueueError('Invalid durable manifest') from exc
        _require(_digest(manifest) == control['digest'], 'Manifest changed')
        rows = db.execute('SELECT * FROM jobs ORDER BY position').fetchall()
        _require(len(rows) == len(manifest['tasks']), 'Task history missing')
        phase = 'integrated_prefix'
        active = 0
        for index, row in enumerate(rows):
            _require(row['position'] == index and row['task_id'] == manifest['tasks'][index]['task_id'],
                     'Task order changed')
            _require(row['state'] in ('queued', 'claimed', 'draft', 'integrated', 'blocked'), 'Invalid state')
            if row['state'] == 'integrated':
                _require(phase == 'integrated_prefix', 'Out-of-order integration')
            elif row['state'] == 'queued':
                phase = 'queued_suffix'
            else:
                _require(phase == 'integrated_prefix', 'Out-of-order reservation')
                phase = 'active'
            if row['state'] != 'queued':
                _require(type(row['token']) is str and re.fullmatch(r'[a-f0-9]{32}', row['token']),
                         'Missing reservation token')
                _require(type(row['worker']) is str and re.fullmatch(r'[A-Za-z0-9_-]{1,80}', row['worker']),
                         'Missing reservation worker')
                if row['state'] == 'claimed':
                    _require(row['evidence'] is None, 'Unexpected claimed outcome')
                else:
                    evidence = _decode(row['evidence'])
                    if row['state'] == 'blocked':
                        _require(type(evidence) is dict and set(evidence) == {'evidence_sha256'}
                            and type(evidence['evidence_sha256']) is str
                            and re.fullmatch(r'[a-f0-9]{64}', evidence['evidence_sha256']),
                            'Invalid blocked outcome')
                    elif row['state'] == 'integrated':
                        _require(type(evidence) is dict and 'integration' in evidence,
                                 'Missing integration evidence')
                        integration = evidence.pop('integration')
                        _require(type(integration) is dict and set(integration) == {
                            'commit_sha', 'review_evidence', 'now'} and _integer(integration['now'])
                            and type(integration['commit_sha']) is str
                            and re.fullmatch(r'[a-f0-9]{40}', integration['commit_sha'])
                            and type(integration['review_evidence']) is str
                            and re.fullmatch(r'[a-f0-9]{64}', integration['review_evidence']),
                            'Invalid integration evidence')
                        _publication_evidence(evidence)
                    else:
                        _publication_evidence(evidence)
            else:
                _require(row['token'] is None and row['worker'] is None and row['evidence'] is None,
                         'Unexpected queued reservation')
            if row['state'] in ('claimed', 'draft', 'blocked'):
                active += 1
        _require(active <= 1, 'Multiple unresolved tasks')
        return manifest, rows, bool(control['stopped'])

    def snapshot(self):
        with self._transaction() as db:
            manifest, rows, stopped = self._read(db)
            reserved = manifest['prior_reserved_cents'] + sum(
                manifest['tasks'][r['position']]['budget_cents'] for r in rows if r['state'] != 'queued')
            return {'manifest': deepcopy(manifest), 'stopped': stopped, 'reserved_cents': reserved,
                    'jobs': [dict(r) for r in rows]}

    def set_stopped(self, stopped):
        _require(type(stopped) is bool, 'Stop flag must be boolean')
        with self._transaction() as db:
            self._read(db)
            db.execute('UPDATE control SET stopped=? WHERE id=1', (int(stopped),))
            self._event(db, 'stop', {'stopped': stopped})

    @staticmethod
    def _event(db, kind, payload):
        db.execute('INSERT INTO events(kind,payload) VALUES(?,?)', (kind, _json(payload)))

    @staticmethod
    def _clock(db, now):
        # Supplied time must come from the trusted host. Retained high-water marks
        # reject accidental rollback; they do not authenticate the system clock.
        for row in db.execute('SELECT payload FROM events'):
            payload = _decode(row['payload'])
            _require(type(payload) is dict, 'Invalid durable event')
            previous = payload.get('now', 0)
            _require(_integer(previous) and now >= previous, 'Host clock moved backwards')

    def claim(self, *, worker, source_sha, fingerprint, now):
        """Atomically reserve once; duplicate wakeups return None, never a work token."""
        _require(type(worker) is str and re.fullmatch(r'[A-Za-z0-9_-]{1,80}', worker), 'Invalid worker')
        _require(_integer(now), 'Invalid clock')
        expired = False
        result = None
        with self._transaction() as db:
            manifest, rows, stopped = self._read(db)
            self._clock(db, now)
            if now >= manifest['expires_at']:
                # Commit the observed expiry before rejecting. Raising inside
                # this transaction would roll the clock observation back and
                # permit a later stale host clock to revive an unclaimed batch.
                db.execute('UPDATE control SET stopped=1 WHERE id=1')
                self._event(db, 'expired', {'now': now})
                expired = True
            else:
                _require(not stopped, 'Queue stopped')
                pending = next((r for r in rows if r['state'] != 'integrated'), None)
                if pending is not None and pending['state'] == 'queued':
                    task = manifest['tasks'][pending['position']]
                    _require(task['source_sha'] == source_sha and task['fingerprint'] == fingerprint,
                             'Source or fingerprint differs from reviewed task')
                    token = uuid.uuid4().hex
                    db.execute("UPDATE jobs SET state='claimed',worker=?,token=? WHERE position=?",
                               (worker, token, pending['position']))
                    self._event(db, 'reserved', {'task_id': task['task_id'], 'token': token,
                                               'budget_cents': task['budget_cents'], 'now': now})
                    result = {'token': token, 'task': deepcopy(task), 'repository': manifest['repository'],
                              'project_id': manifest['project_id'], 'batch_id': manifest['batch_id']}
        _require(not expired, 'Batch expired; durable stop recorded')
        return result

    def _job(self, db, token, expected):
        manifest, rows, stopped = self._read(db)
        _require(type(token) is str, 'Invalid reservation token')
        job = next((r for r in rows if r['token'] == token), None)
        _require(job is not None and job['state'] == expected, 'Stale reservation or immutable outcome')
        return job, manifest, stopped

    def record_draft(self, token, *, pr_number, commit_sha, artifact_sha256, cleanup_confirmed, now):
        """Record already completed remote effects, never perform or authorize them.

        May record after stop/expiry: reconciliation must retain actual effects.
        A trusted live publisher must independently stop before remote mutation.
        """
        _require(_integer(pr_number, 1) and type(cleanup_confirmed) is bool and cleanup_confirmed,
                 'Draft and confirmed cleanup required')
        _require(type(commit_sha) is str and re.fullmatch(r'[a-f0-9]{40}', commit_sha)
                 and type(artifact_sha256) is str and re.fullmatch(r'[a-f0-9]{64}', artifact_sha256)
                 and _integer(now), 'Invalid publication evidence')
        with self._transaction() as db:
            job, _, _ = self._job(db, token, 'claimed')
            self._clock(db, now)
            evidence = {'pr_number': pr_number, 'commit_sha': commit_sha,
                        'artifact_sha256': artifact_sha256, 'cleanup_confirmed': True, 'now': now}
            db.execute("UPDATE jobs SET state='draft',evidence=? WHERE position=?",
                       (_json(evidence), job['position']))
            self._event(db, 'draft_recorded', {'token': token, **evidence})

    def record_integration(self, token, *, reviewed_commit, integration_commit, review_evidence, now):
        """Trusted host records independently verified review/integration, not AI approval."""
        _require(all(type(v) is str and re.fullmatch(pattern, v) for v, pattern in (
            (reviewed_commit, r'[a-f0-9]{40}'), (integration_commit, r'[a-f0-9]{40}'),
            (review_evidence, r'[a-f0-9]{64}'))) and _integer(now), 'Invalid integration evidence')
        with self._transaction() as db:
            job, _, _ = self._job(db, token, 'draft')
            self._clock(db, now)
            evidence = json.loads(job['evidence'])
            _require(evidence['commit_sha'] == reviewed_commit, 'Review is for another candidate')
            evidence['integration'] = {'commit_sha': integration_commit,
                'review_evidence': review_evidence, 'now': now}
            db.execute("UPDATE jobs SET state='integrated',evidence=? WHERE position=?",
                       (_json(evidence), job['position']))
            self._event(db, 'integration_recorded', {'token': token, **evidence['integration']})

    def block(self, token, *, evidence_sha256):
        """Unknown outcomes remain reserved forever; no automatic retry/unlock API."""
        _require(type(evidence_sha256) is str and re.fullmatch(r'[a-f0-9]{64}', evidence_sha256),
                 'Invalid failure evidence')
        with self._transaction() as db:
            job, _, _ = self._job(db, token, 'claimed')
            db.execute("UPDATE jobs SET state='blocked',evidence=? WHERE position=?",
                       (_json({'evidence_sha256': evidence_sha256}), job['position']))
            self._event(db, 'blocked', {'token': token, 'evidence_sha256': evidence_sha256})
