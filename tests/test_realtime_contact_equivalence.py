"""Deterministic contact coverage beyond the successful paired browser match."""
from copy import deepcopy
import unittest

from parallax_relay.realtime import physics


def action(kind, ticks=None, direction=None, jump_at=None):
    return {'kind': kind, 'ticks': ticks, 'direction': direction, 'jump_at': jump_at}


def fixture(name, inspect):
    world = physics.initial_world()
    programs = {role: [] for role in physics.ROLES}
    ticks = 1
    if name == 'fall':
        programs['SPECTRA'] = [action('RUN', ticks=90, direction=1, jump_at=88)]
        ticks = 120
    elif name == 'underside':
        world.bridge_powered = True
        robot = world.robots['SPECTRA']
        robot.x = 6 * physics.TILE
        robot.y = physics.DECK.bottom - physics.HEIGHT - 1
        robot.vy, robot.grounded = 10, False
    elif name == 'wall':
        robot = world.robots['FLUX']
        robot.x = physics.RIGHT_EDGE - physics.HALF_WIDTH - physics.DRIVE
        robot.y = physics.BANK_HEIGHT
        programs['FLUX'] = [action('RUN', ticks=5, direction=1)]
        ticks = 5
    elif name == 'blocked':
        programs['SPECTRA'] = [action('VENT')]
    else:
        raise ValueError(name)
    original = deepcopy(programs)
    states, events = [], []
    for offset in range(ticks):
        events.extend(deepcopy(physics.step(world, programs, offset)))
        if inspect:
            # A spectator may transform the detached public frame without
            # altering authoritative state or the sealed commands.
            public = world.snapshot()
            public['robots'].clear()
        states.append(deepcopy(world.replay_state()))
    if programs != original:
        raise AssertionError('Physics mutated a command program')
    return states, events


class ContactEquivalenceTest(unittest.TestCase):
    def test_contact_traces_survive_spectator_sampling(self):
        expected = {'fall': {'fell', 'respawn'}, 'underside': {'underside_contact'},
                    'wall': {'side_contact'}, 'blocked': {'blocked'}}
        for name, kinds in expected.items():
            with self.subTest(scenario=name):
                baseline = fixture(name, False)
                sampled = fixture(name, True)
                self.assertEqual(baseline, sampled)
                self.assertTrue(kinds <= {event['kind'] for event in baseline[1]})


if __name__ == '__main__':
    unittest.main()
