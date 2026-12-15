"""The turn-based engine-to-agent observation boundary."""
import json

from .illustration import (
    Actor, CELL, CIRCUIT_ROW, CLOSED, CONSOLE, EXIT, HEAT, Mark, OPEN,
    SENSOR_FORMATS, SHARD, UNIT, Viewport, render_player_view,
)
from .protocol import Observation, ROLES
from .state import WorldState, public_hud


def _span(first, last):
    return first * UNIT - UNIT // 2, last * UNIT + UNIT // 2, 0


def _banks(width, gaps):
    left = 0
    for gap in (*sorted(gaps), width):
        if left < gap:
            yield _span(left, gap - 1)
        left = gap + 1


def observe(world: WorldState, role: str) -> Observation:
    room = world.room
    hud = public_hud(world, role)
    hud['sensor_format'] = SENSOR_FORMATS[role]
    viewport = Viewport(-UNIT // 2, room.width * UNIT - UNIT // 2)
    gaps = {column for bridge in room.bridges for column in bridge.gap}
    decks, traces = [], []
    marks = [Mark(room.exit * UNIT, 0, 'Exit', EXIT,
                  'exit-open' if world.exit_unlocked else 'exit-closed')]
    for index, bridge in enumerate(room.bridges):
        key = f'bridge_{index}'
        powered = key in world.powered_bridges
        if powered:
            decks.append(_span(min(bridge.gap), max(bridge.gap)))
        x = bridge.motor * UNIT
        marks.append(Mark(x, 0, '', CONSOLE, 'motor-console'))
        if role == 'PYRA':
            heat = world.motor_heats[key]
            marks.append(Mark(x, 0, f'Heat {heat}', HEAT[min(heat, len(HEAT) - 1)], heat=heat))
        if role == 'FLUX':
            traces.append((x, (min(bridge.gap) + max(bridge.gap)) * UNIT // 2, CLOSED if powered else OPEN))
            marks.append(Mark(x, 0, 'Bridge ON' if powered else 'Bridge OFF',
                              CLOSED if powered else OPEN, row=CIRCUIT_ROW))
    if role == 'SPECTRA' and not world.shard_collected:
        marks.append(Mark(room.shard * UNIT, 45, 'Shard', SHARD, 'memory-shard'))
    if role == 'FLUX':
        marks.extend(Mark(cell * UNIT, 30, 'Energy cell', CELL, 'energy-cell')
                     for cell in room.cells if cell not in world.collected_cells)
    actors = tuple(Actor(name, world.robots[name].x * UNIT) for name in ROLES)
    image = render_player_view(role, world.turn + 1, world.turn, viewport,
                               banks=tuple(_banks(room.width, gaps)), decks=decks, actors=actors, marks=marks, traces=traces, turn_based=True)
    return Observation(role, world.turn, json.dumps(hud, sort_keys=True), image)
