"""Shared action-window policies for real-time physics."""

from enum import Enum

from . import physics
from ..protocol import ROLES


class Policy(Enum):
    FIXED = 'fixed'
    IMMEDIATE = 'immediate'
    SHORT = 'settle-6'
    LONG = 'settle-12'


def _positions(world):
    return tuple((world.robots[r].x, world.robots[r].y) for r in ROLES)


class Settlement:
    """Observe one sealed window, after each step. The host owns the hard cap and victory."""

    def __init__(self, policy: Policy, world: physics.World, programs: dict):
        self.policy = policy
        self.required = {Policy.FIXED: None, Policy.IMMEDIATE: 0,
                         Policy.SHORT: 6, Policy.LONG: 12}[policy]
        # Honor even trailing explicit waits. Only the engine's implicit padding is disposable.
        self.end = max(sum(c['ticks'] if c['kind'] in ('WAIT', 'RUN') else 1
                           for c in programs[r]) for r in ROLES)
        self.start = world.tick
        self.initial = _positions(world)
        self.interacted = False
        self.quiet = 0

    def ready(self, world: physics.World, events: list[dict]) -> bool:
        if self.required is None or world.completed:
            return False
        self.interacted |= any(e['kind'] in ('vented', 'rerouted', 'shard_collected', 'cell_collected',
                                             'relay_vented', 'relay_powered') for e in events)
        elapsed = world.tick - self.start
        # No acceleration for idle, blocked-only, or out-and-back windows.
        progressed = self.interacted or _positions(world) != self.initial
        stable = all(b.grounded and b.vx == b.vy == 0 and b.pose == 'idle' and b.side_contact is None
                     for b in world.robots.values())
        if elapsed < self.end or not progressed or not stable:
            self.quiet = 0
            return False
        # Count only quiet ticks after the last explicit command. Landing and
        # contact release must finish before we can hand off a stable snapshot.
        self.quiet = self.quiet + 1 if elapsed > self.end and not events else 0
        return self.quiet >= self.required
