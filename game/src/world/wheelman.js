// Staging for the Scorcher street event. The card describes the collision;
// the park shows what is either side of it. The woman and her parcels are
// placed behind the player, out of view, and the wheelman rides the nearest
// park walk past her and past the player. Nothing here touches Three.js:
// scene/Wheelman.jsx draws whatever `scorcher` holds.

import { PATHS } from './centralPark.js';

const SPEED = 8;
// How far off a walk the player may stand and still get the staging.
const REACH = 7;
const VICTIM_BEHIND = 5.5;
// Riding room wanted before the first person he passes and after the last.
const LEAD = 26;
const RUN_OUT = 60;
const LEAST_ROOM = 12;
const PASSING_GAP = 1.4;

// ride: { points, offset, from, direction, length, speed, travelled }
// victim: { points, at, offset, direction, struckAfter, name, seed, gather }
export const scorcher = { ride: null, victim: null };

function lengths(points) {
  const sums = [0];
  for (let index = 1; index < points.length; index += 1) {
    sums.push(sums[index - 1] + Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]));
  }
  return sums;
}

// A point `at` metres along a walk, shifted `offset` metres to the left of
// the direction of increasing distance. ux, uz is that direction; total is
// the length of the walk.
export function pathPoint(points, at, offset = 0) {
  const sums = lengths(points);
  let index = 1;
  while (index < points.length - 1 && sums[index] < at) index += 1;
  const [x1, z1] = points[index - 1];
  const [x2, z2] = points[index];
  const span = sums[index] - sums[index - 1];
  const ux = (x2 - x1) / span;
  const uz = (z2 - z1) / span;
  const along = at - sums[index - 1];
  return { x: x1 + ux * along + uz * offset, z: z1 + uz * along - ux * offset, ux, uz, total: sums.at(-1) };
}

// The closest point of a walk to x, z: how far away, how far along, and how
// far to its left.
export function nearestOnWalk(points, x, z) {
  const sums = lengths(points);
  let best = null;
  for (let index = 1; index < points.length; index += 1) {
    const [x1, z1] = points[index - 1];
    const span = sums[index] - sums[index - 1];
    const ux = (points[index][0] - x1) / span;
    const uz = (points[index][1] - z1) / span;
    const along = Math.min(span, Math.max(0, (x - x1) * ux + (z - z1) * uz));
    const distance = Math.hypot(x - x1 - ux * along, z - z1 - uz * along);
    if (!best || distance < best.distance) {
      best = { distance, at: sums[index - 1] + along, offset: (x - x1) * uz - (z - z1) * ux, ux, uz, total: sums.at(-1) };
    }
  }
  return best;
}

// player: { x, z, yaw } with yaw as the camera's (0 faces -z, positive turns
// left). Returns the seconds until he has passed everyone, or 0 when the
// player is nowhere a wheelman could ride; the card then stands alone.
export function stageScorcher(player, identity = {}, seed = 1) {
  let walk = null;
  for (const path of PATHS) {
    const found = nearestOnWalk(path.points, player.x, player.z);
    if (!walk || found.distance < walk.distance) walk = { ...found, points: path.points };
  }
  if (!walk || walk.distance > REACH) return 0;

  // She stands along the walk on whichever side the player is not looking.
  const facing = -Math.sin(player.yaw) * walk.ux - Math.cos(player.yaw) * walk.uz;
  const behind = facing > 0 ? -1 : 1;
  const victimAt = walk.at + behind * VICTIM_BEHIND;
  if (victimAt < 1 || victimAt > walk.total - 1) return 0;

  // He comes from behind the player if the walk has the room, else head on.
  for (const direction of [-behind, behind]) {
    const first = direction > 0 ? Math.min(victimAt, walk.at) : Math.max(victimAt, walk.at);
    const last = direction > 0 ? Math.max(victimAt, walk.at) : Math.min(victimAt, walk.at);
    const from = Math.min(walk.total, Math.max(0, first - direction * LEAD));
    const to = Math.min(walk.total, Math.max(0, last + direction * RUN_OUT));
    if (Math.abs(first - from) < LEAST_ROOM || Math.abs(to - last) < LEAST_ROOM) continue;

    // His line clears the player on the side nearer the middle of the walk.
    // She stands just inside his line, so both of them keep to the walk.
    const offset = walk.offset > 0 ? walk.offset - PASSING_GAP : walk.offset + PASSING_GAP;
    scorcher.ride = {
      points: walk.points, offset, from, direction, length: Math.abs(to - from), speed: SPEED, travelled: 0,
    };
    scorcher.victim = {
      points: walk.points,
      at: victimAt,
      offset: offset + (offset >= walk.offset ? -0.75 : 0.75),
      direction,
      struckAfter: Math.abs(victimAt - from),
      name: identity.name ?? 'A woman',
      seed,
      gather: null,
    };
    return (Math.abs(last - from) + 9) / SPEED;
  }
  return 0;
}

// The player's choice on the card: with help the parcels are back in her
// arms in a moment; otherwise she gathers them herself, slowly.
export function resolveScorcher(choiceId) {
  if (scorcher.victim) scorcher.victim.gather = choiceId === 'help' ? 'helped' : 'alone';
}

export function clearScorcher() {
  scorcher.ride = null;
  scorcher.victim = null;
}
