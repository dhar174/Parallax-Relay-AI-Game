"""The turn-based engine-to-agent observation boundary."""
import json

from .illustration import (
    Actor, CONSOLE, EXIT, Mark, SENSOR_FORMATS, SHARD, UNIT, Viewport, render_player_view,
)
from .realtime import flux_view, pyra_view
from .realtime.sensor_art import Field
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
    decks = tuple(_span(min(b.gap), max(b.gap)) for i, b in enumerate(room.bridges)
                  if f'bridge_{i}' in world.powered_bridges)
    banks = tuple(_banks(room.width, gaps))
    actors = tuple(Actor(name, world.robots[name].x * UNIT) for name in ROLES)
    if role == 'SPECTRA':
        marks = [Mark(room.exit * UNIT, 0, 'Exit', EXIT,
                      'exit-open' if world.exit_unlocked else 'exit-closed')]
        marks.extend(Mark(b.motor * UNIT, 0, '', CONSOLE, 'motor-console') for b in room.bridges)
        if not world.shard_collected:
            marks.append(Mark(room.shard * UNIT, 45, 'Shard', SHARD, 'memory-shard'))
        image = render_player_view(role, world.turn + 1, world.turn, viewport, banks=banks,
                                   decks=decks, actors=actors, marks=marks, turn_based=True)
    else:
        floor = pyra_view._LEFT if role == 'PYRA' else flux_view._LEFT
        field = Field.project(viewport, floor, actors, banks + decks, [(room.exit * UNIT, 0, world.exit_unlocked)])
        if role == 'PYRA':
            motors = tuple((field.columns[b.motor], world.motor_heats[f'bridge_{i}'])
                           for i, b in enumerate(room.bridges))
            image = pyra_view.render_motors(field, motors)
        else:
            circuits = tuple(flux_view.Circuit(
                field.columns[b.motor], viewport.x(min(b.gap) * UNIT - UNIT // 2),
                viewport.x(max(b.gap) * UNIT + UNIT // 2), floor, f'bridge_{i}' in world.powered_bridges)
                for i, b in enumerate(room.bridges))
            cells = tuple((field.columns[c], floor - 90) for c in room.cells if c not in world.collected_cells)
            image = flux_view.render_circuits(field, circuits, cells)
    return Observation(role, world.turn, json.dumps(hud, sort_keys=True), image)
