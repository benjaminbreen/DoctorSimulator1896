import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_DECK } from '../src/world/streetEvents.js';
import { STAGINGS, clearStaged, staged, stageEvent } from '../src/world/eventStaging.js';

// On the pond walk, looking west along it.
const PLAYER = { x: 58, z: 63.4, yaw: Math.PI / 2 };
const FACING = [-Math.sin(PLAYER.yaw), -Math.cos(PLAYER.yaw)];
const entry = (id, seed = 5) => ({ event: EVENT_DECK.find((event) => event.id === id), identity: {}, seed });

test('every staging belongs to an event in the deck', () => {
  for (const id of Object.keys(STAGINGS)) assert.ok(EVENT_DECK.some((event) => event.id === id), id);
});

test('staged figures start behind the player, never in view', () => {
  for (const id of Object.keys(STAGINGS)) {
    assert.equal(stageEvent(entry(id), PLAYER, () => {}), true, id);
    for (const figure of staged.current.figures) {
      const ahead = (figure.x - PLAYER.x) * FACING[0] + (figure.z - PLAYER.z) * FACING[1];
      assert.ok(ahead < 0, `${id}: ${figure.cast} is ${ahead.toFixed(1)} m ahead`);
    }
    clearStaged();
  }
});

test('a figure that must lie on a walk is not staged far from one', () => {
  assert.equal(stageEvent(entry('man-down'), { x: 20, z: 20, yaw: 0 }, () => {}), false);
  assert.equal(staged.current, null);
});
