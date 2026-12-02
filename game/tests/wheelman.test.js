import test from 'node:test';
import assert from 'node:assert/strict';
import { clearScorcher, pathPoint, scorcher, stageScorcher } from '../src/world/wheelman.js';

// On the pond walk, looking west along it.
const PLAYER = { x: 58, z: 63.4, yaw: Math.PI / 2 };

test('the scorcher is staged behind the player and rides clear of him', () => {
  clearScorcher();
  const seconds = stageScorcher(PLAYER, { name: 'Nora Clark' });
  assert.ok(seconds > 2 && seconds < 8, `card after ${seconds}s`);
  const { ride, victim } = scorcher;
  const her = pathPoint(victim.points, victim.at, victim.offset);
  const facing = [-Math.sin(PLAYER.yaw), -Math.cos(PLAYER.yaw)];
  assert.ok((her.x - PLAYER.x) * facing[0] + (her.z - PLAYER.z) * facing[1] < 0, 'she is behind him');

  let nearPlayer = Infinity;
  let nearHer = Infinity;
  for (let travelled = 0; travelled <= ride.length; travelled += 0.25) {
    const at = pathPoint(ride.points, ride.from + ride.direction * travelled, ride.offset);
    nearPlayer = Math.min(nearPlayer, Math.hypot(at.x - PLAYER.x, at.z - PLAYER.z));
    nearHer = Math.min(nearHer, Math.hypot(at.x - her.x, at.z - her.z));
  }
  assert.ok(nearPlayer > 1.2, `passes the player at ${nearPlayer} m`);
  assert.ok(nearHer < 1, `passes her at ${nearHer} m`);
});

test('no staging away from the park walks', () => {
  clearScorcher();
  assert.equal(stageScorcher({ x: 128, z: 90, yaw: 0 }), 0);
  assert.equal(scorcher.ride, null);
});
