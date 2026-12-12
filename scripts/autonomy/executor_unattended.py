"""Separate, default-off no-tap mode; never weakens legacy/recovery environment checks.

Only the trusted controller calls this boundary. A repository flag alone is not
execution authority: the current source-bound acceptance is always validated first.
No settings, signatures, credentials or external state are changed here.
"""
import os

from bounded_coding_pilot import PilotError
from executor_build_guard import (STANDING_DECISION, STANDING_VARIABLE,
    owner_acceptance_marker, require_build_attestation)


def require_execution_environment(github, root, sha, context, *, now=None):
    """Validate the exact acceptance, then select strict manual or D-011 no-tap mode.

    A present per-run acceptance retains precedence, including invalid/expired
    values; it must never silently fall back to standing authority. Recovery and
    diagnostic callers continue using github.environment() directly, with reviewers.
    Return the verified acceptance marker for binding to the durable reservation.
    """
    flag = os.environ.get('SKYCAR_UNATTENDED_ENABLED', '')
    if flag not in ('', 'false', 'true'):
        raise PilotError('Unattended stop switch is invalid')
    require_build_attestation(root, sha, now, context=context)
    marker = owner_acceptance_marker()
    unattended = (flag == 'true'
        and not os.environ.get('SKYCAR_GENERATED_BUILD_ATTESTATION', '')
        and bool(os.environ.get(STANDING_VARIABLE, ''))
        and marker is not None and marker.get('decision_id') == STANDING_DECISION)
    if unattended:
        github.environment(unattended=True)
    else:
        github.environment()
    return marker
