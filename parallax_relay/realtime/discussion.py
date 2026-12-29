"""Opt-in offline scheduling. No access to role histories, world snapshots or private clues."""
from dataclasses import dataclass

from ..protocol import ROLES
from .physics import DRIVE, HALF_WIDTH

POLICIES = ('every', 'unanimous', 'public-state')
VOTES = ('continue', 'neutral', 'regroup')


@dataclass(frozen=True)
class Travel:
    exit_x: int
    energy: int
    coolant: int


def public_travel(actors, bank, open_exit, energy, coolant):
    """Use only shared sprite poses, visible terrain, exit lamp and public resources."""
    if open_exit is None or len(actors) != len(ROLES):
        return None
    if any(a.pose != 'idle' or a.y != bank.top or
           not bank.left + HALF_WIDTH <= a.x <= bank.right - HALF_WIDTH for a in actors):
        return None
    return Travel(open_exit, energy, coolant)


def routine_actions(actions, x, exit_x, *, momentum=False):
    """A routine request can wait or drive toward the exit without passing it."""
    if momentum:
        from .physics import TickInput, duration, horizontal_speed
        direction = 1 if exit_x > x else -1
        speed = 0  # public_travel only admits stationary, supported actors
        for action in actions:
            if (action['kind'] not in ('WAIT', 'RUN', 'WALK', 'BRAKE') or action['jump_at'] is not None
                    or action['direction'] not in (None, direction)):
                return False
            control = TickInput(action['direction'] or 0, kind=action['kind'])
            for _ in range(duration(action)):
                speed = horizontal_speed(speed, control, True)
                x += speed
                if direction * (exit_x - x) < 0:
                    return False
        # Implicit neutral padding must also be safe.
        while speed:
            speed = horizontal_speed(speed, TickInput(), True)
            x += speed
        return direction * (exit_x - x) >= 0
    for action in actions:
        if action['kind'] == 'WAIT':
            continue
        if action['kind'] != 'RUN' or action['jump_at'] is not None:
            return False
        distance = action['direction'] * (exit_x - x)
        if distance < DRIVE * action['ticks']:
            return False
        x += action['direction'] * DRIVE * action['ticks']
    return True


class Discussion:
    def __init__(self, policy):
        if policy not in POLICIES:
            raise ValueError('Unknown discussion policy')
        self.policy = policy
        self.previous = None
        self.window = 0
        self.skipped = False
        self.failed = False
        self.votes = {}

    def decide(self, window, travel):
        if window == 1:
            reason = 'opening'
        elif self.skipped:
            reason = 'after_routine'
        elif (self.failed or window != self.window + 1 or set(self.votes) != set(ROLES)
              or any(vote not in VOTES for vote in self.votes.values())):
            reason = 'incomplete_round'
        elif 'regroup' in self.votes.values():
            reason = 'requested'
        elif travel is None:
            reason = 'coordination_required'
        elif travel != self.previous:
            reason = 'public_change'
        elif self.policy == 'every':
            reason = 'every_window'
        elif self.policy == 'unanimous' and set(self.votes.values()) != {'continue'}:
            reason = 'no_consensus'
        else:
            reason = 'routine'
        self.window, self.previous = window, travel
        self.skipped = reason == 'routine'
        self.votes = {}
        self.failed = False
        return reason
