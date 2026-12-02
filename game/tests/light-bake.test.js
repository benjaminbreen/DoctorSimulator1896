import test from 'node:test';
import assert from 'node:assert/strict';
import { bakeRoom } from '../src/world/lightBake.js';

// A 6 x 8 m room, 3.5 m high, with one window in the north wall. The north
// wall is cut around the window, as deriveRoom cuts real walls.
function room(items = []) {
  const wall = (position, size) => ({ position, size, albedo: '#b0a890' });
  return {
    shell: [
      { position: [0, -0.05, 0], size: [6, 0.1, 8], albedo: '#7a5636' },
      { position: [0, 3.55, 0], size: [6, 0.1, 8], albedo: '#eeeeee' },
      wall([-3.1, 1.75, 0], [0.2, 3.5, 8]),
      wall([3.1, 1.75, 0], [0.2, 3.5, 8]),
      wall([0, 1.75, 4.1], [6, 3.5, 0.2]),
      wall([-2, 1.75, -4.1], [2.4, 3.5, 0.2]),
      wall([2, 1.75, -4.1], [2.4, 3.5, 0.2]),
      wall([0, 0.4, -4.1], [1.6, 0.8, 0.2]),
      wall([0, 3.15, -4.1], [1.6, 0.7, 0.2]),
    ],
    items,
    windows: [{ position: [0, 1.6, -4.1], width: 1.6, height: 1.6, normal: [0, 0, -1] }],
    suns: [{ direction: [0, 0.6, -0.8], intensity: 2 }],
    lights: [{ position: [0, 3, 0], intensity: 10 }],
    bounds: { min: [-3, 0, -4], max: [3, 3.5, 4] },
    skyRadiance: 4,
  };
}

// The floor texel nearest a point, read from the day layer.
function floorAt(result, x, z) {
  const face = result.faces.find((f) => f.boxIndex === 0 && f.k === 1 && f.sign === 1);
  // Floor face: u runs along z (axis 2), v along x (axis 0), from the min corner.
  const i = Math.floor(((z + 4) / 8) * face.w);
  const j = Math.floor(((x + 3) / 6) * face.h);
  const index = ((face.y + j) * result.width + face.x + i) * 3;
  return result.day[index];
}

test('baked light is finite and falls off away from the window', () => {
  const result = bakeRoom(room());
  for (const layer of [result.day, result.gas]) {
    assert.ok(layer.every(Number.isFinite));
    assert.ok(layer.every((v) => v >= 0));
  }
  // Only the inner faces are baked: floor, ceiling and the walls' room sides.
  assert.ok(result.faces.length >= 6);
  const near = floorAt(result, 0, -3.3);
  const far = floorAt(result, 0, 3.3);
  assert.ok(near > far * 2, `near ${near} far ${far}`);
});

test('furniture darkens the floor beneath it', () => {
  const open = floorAt(bakeRoom(room()), 0, -1);
  const table = { kind: 'furniture', position: [0, 0.4, -1], size: [1.6, 0.8, 1.6], yaw: 0, color: '#3a2a1c' };
  const covered = floorAt(bakeRoom(room([table])), 0, -1);
  assert.ok(covered < open * 0.7, `under ${covered} open ${open}`);
});
