"""Check approved artwork at the observation boundary, not just the drawing helpers."""
from io import BytesIO
from pathlib import Path
import unittest

from PIL import Image, ImageChops

from parallax_relay.observations import observe as turn_observe
from parallax_relay.protocol import ROLES
from parallax_relay.rooms import rooms
from parallax_relay.state import initial_world
from parallax_relay.realtime import physics, two_route
from parallax_relay.realtime.observations import observe
from parallax_relay.realtime.settings import Settings


ROOT = Path(__file__).resolve().parents[1] / 'docs' / 'verification'


def pixels(sample):
    with Image.open(BytesIO(sample.image_png)) as image:
        return image.convert('RGB')


class ApprovedInputs(unittest.TestCase):
    def test_raised_span_approved_frames(self):
        # Approved contacts follow terrain. The current editions also have an exit lamp.
        for role, folder, cases in (
            ('PYRA', 'pyra-thermal-bloom', [
                ('threshold', (2, 4, 4), False, 4), ('cooled', (2, 4, 4), False, 1),
                ('rising', (2, 4, 4), True, 3), ('crossing', (6, 7, 9), True, 3)]),
            ('FLUX', 'flux-circuit-relief', [
                ('idle', (1, 2, 3), False, 4), ('powered-crossing', (5, 7, 8), True, 3),
                ('cell-collected', (8, 9, 10), True, 3), ('cluster-at-relay', (4, 4, 4), True, 3)]),
        ):
            for name, columns, powered, heat in cases:
                with self.subTest(role=role, name=name):
                    world = physics.initial_world()
                    world.bridge_powered = powered
                    world.heat = heat
                    world.cell_collected = name == 'cell-collected'
                    for robot, column in zip(ROLES, columns):
                        actor = world.robots[robot]
                        actor.x = column * physics.TILE
                        actor.y = physics.BANK_HEIGHT if actor.x >= physics.GAP_RIGHT else 0
                    image = pixels(observe(world, role, 1, Settings.offline()))
                    with Image.open(ROOT / ('2026-11-25-' + folder) / (name + '.png')) as reference:
                        delta = ImageChops.difference(image, reference.convert('RGB'))
                    # Leave room for the lamp and the bundled font's badge glyphs.
                    red, green, blue = delta.split()
                    diff = ImageChops.lighter(red, ImageChops.lighter(green, blue))
                    changed = image.width * image.height - diff.histogram()[0]
                    self.assertLess(changed, 850)
                    if role == 'PYRA':
                        self.assertEqual(delta.getbbox(), (762, 129, 783, 145))

    def assert_sensor_colors(self, samples):
        for role in ROLES:
            image = pixels(samples[role])
            self.assertEqual(image.size, (850, 295))
            r, g, b = image.getpixel((12, 8))
            if role == 'SPECTRA':
                self.assertGreater(min(r, g, b), 180)
            elif role == 'PYRA':
                self.assertTrue(g < r < b < 75)
                self.assertEqual(image.getpixel((181, 55)), (187, 165, 200))
            else:
                self.assertTrue(r < g < b < 85)

    def test_catalog_motors_arrows_and_private_cells(self):
        for room in rooms():
            with self.subTest(room=room.id):
                world = initial_world(room.id)
                samples = {r: turn_observe(world, r) for r in ROLES}
                self.assert_sensor_colors(samples)
                thermal = pixels(samples['PYRA'])
                circuit = pixels(samples['FLUX'])

                def x(column):
                    return round(38 + (column + 0.5) * 774 / room.width)

                for i, bridge in enumerate(room.bridges):
                    heat = bridge.heat
                    core = [(119, 119, 134), (170, 158, 182), (214, 154, 134), (255, 215, 169), (255, 248, 235)]
                    self.assertEqual(thermal.getpixel((x(bridge.motor), 191)), core[min(heat, 4)])
                    for bar in range(4):
                        filled = thermal.getpixel((90 + bar * 25 + i * 639, 65)) != (37, 32, 53)
                        self.assertEqual(filled, bar < heat)
                    world.powered_bridges = {f'bridge_{i}'}
                    powered = pixels(turn_observe(world, 'FLUX'))
                    for j, other in enumerate(room.bridges):
                        # Bright wire at the motor foot only for the active bridge.
                        self.assertEqual(powered.getpixel((x(other.motor), 211)) == (240, 255, 248), i == j)
                world.powered_bridges.clear()
                world.collected_cells.update(room.cells)
                for r in ('SPECTRA', 'PYRA'):
                    self.assertEqual(turn_observe(world, r), samples[r])
                collected = pixels(turn_observe(world, 'FLUX'))
                for cell in room.cells:
                    self.assertEqual(circuit.getpixel((x(cell), 101)), (240, 255, 248))
                    self.assertNotEqual(collected.getpixel((x(cell), 101)), (240, 255, 248))

    def test_two_route_closed_and_powered_are_distinct(self):
        for side in ('left', 'right'):
            world = two_route.initial_world(side)
            samples = {r: two_route.observe(world, r, 1) for r in ROLES}
            self.assert_sensor_colors(samples)
            off = pixels(samples['FLUX'])
            world.powered_route = side
            world.bridge_powered = True
            on = pixels(two_route.observe(world, 'FLUX', 2))
            for name, route in two_route.ROUTES.items():
                x = two_route.VIEWPORT.x(route.motor)
                self.assertEqual(off.getpixel((x, 47)) == (141, 255, 224), name == side)
                self.assertNotEqual(off.getpixel((x, 211)), (240, 255, 248))
                self.assertEqual(on.getpixel((x, 211)) == (240, 255, 248), name == side)
            world.motor_heat[side] = 1
            cooled = pixels(two_route.observe(world, 'PYRA', 2))
            for name, route in two_route.ROUTES.items():
                x = two_route.VIEWPORT.x(route.motor)
                self.assertEqual(cooled.getpixel((x, 191)) == (170, 158, 182), name == side)
