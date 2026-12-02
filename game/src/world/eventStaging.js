// Puts a street event's people into the park before its card opens, so the
// card describes something the player can see. Two ways of doing it:
//   approach: the speaker starts behind the player, walks up, and stops in
//             front of him to one side of where the card will be.
//   reveal:   the figures are placed behind the player and the camera turns
//             to them as the card opens.
// Either way nobody appears in view. No Three.js here: scene/StagedEvent.jsx
// draws whatever `staged.current` holds. The Scorcher has its own module.

import { PATHS } from './centralPark.js';
import { buildWalkGraph } from './walkGraph.js';
import { nearestOnWalk, pathPoint, resolveScorcher, stageScorcher } from './wheelman.js';

// cast: a figure key in scene/StagedEvent.jsx. prop: what is in their hand.
// DRAFT: who plays whom is my guess at the nearest figure the park has.
export const STAGINGS = Object.freeze({
  'curbstone-consult': { act: 'approach', cast: 'man' },
  'tonic-agent': { act: 'approach', cast: 'gentleman', prop: 'tract' },
  reporter: { act: 'approach', cast: 'gentleman', prop: 'notebook' },
  extra: { act: 'approach', cast: 'boy', prop: 'newspaper' },
  'veteran-alms': { act: 'approach', cast: 'oldMan' },
  bootblack: { act: 'approach', cast: 'boy', prop: 'box' },
  'prescription-boy': { act: 'approach', cast: 'boy', prop: 'prescription' },
  'tract-hander': { act: 'approach', cast: 'lady', prop: 'tract' },
  matron: { act: 'approach', cast: 'lady' },
  'lost-child': { act: 'reveal', cast: 'child', behind: 3.5 },
  'man-down': { act: 'reveal', cast: 'man', behind: 6.5, pose: 'lie', crowd: ['woman', 'lady', 'oldMan'] },
  pickpocket: { act: 'reveal', cast: 'boy', flees: true },
});

const SPAWN_BEHIND = 6;
// How far off a walk the player may stand for figures to be put on it.
const WALK_REACH = 8;
// If the speaker has not reached the player by now, the card opens anyway.
const ARRIVE_BY_SECONDS = 12;
const TURN_SECONDS = 0.8;

// current: { eventId, act, side, turn, phase, choice, figures, open }
// phase: 'arriving' | 'waiting' | 'resolved'. side: +1 puts the speaker to
// the player's right. figures: [{ cast, prop, pose, lead, flees, x, z, yaw }]
export const staged = { current: null };
let timer = null;
let walks = null;

// A point `distance` metres along a nearby walk or sidewalk, on the side the
// player is not looking. Walks are clear ground; a point straight behind him
// might be inside a wall. Null when no walk near him runs that far.
export function spotBehind(player, distance) {
  // Park walks whole; sidewalks as the graph has them, in block-long pieces.
  walks ??= [
    ...PATHS.map((path) => path.points),
    ...buildWalkGraph().edges.filter((edge) => edge.kind === 'sidewalk').map((edge) => edge.points),
  ];
  const near = walks
    .map((points) => ({ ...nearestOnWalk(points, player.x, player.z), points }))
    .filter((found) => found.distance <= WALK_REACH)
    .sort((a, b) => a.distance - b.distance);
  for (const walk of near) {
    const facing = -Math.sin(player.yaw) * walk.ux - Math.cos(player.yaw) * walk.uz;
    const at = walk.at + (facing > 0 ? -1 : 1) * distance;
    if (at < 0 || at > walk.total) continue;
    return pathPoint(walk.points, at, Math.max(-1, Math.min(1, walk.offset)));
  }
  return null;
}

function straightBehind(player, distance, aside = 0) {
  return {
    x: player.x + Math.sin(player.yaw) * distance + Math.cos(player.yaw) * aside,
    z: player.z + Math.cos(player.yaw) * distance - Math.sin(player.yaw) * aside,
  };
}

const facingPoint = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);

// entry: the event entry DayFlow holds. player: { x, z, yaw } with the
// camera's yaw. open: shows the card. Returns false when this event cannot
// be staged here; the caller then opens the card itself.
export function stageEvent(entry, player, open) {
  clearStaged();
  const id = entry.event.id;
  if (id === 'scorcher') {
    const seconds = stageScorcher(player, entry.identity, entry.seed);
    if (!seconds) return false;
    timer = setTimeout(open, seconds * 1000);
    return true;
  }
  const plan = STAGINGS[id];
  if (!plan) return false;
  const side = Math.trunc(entry.seed ?? 1) % 2 ? 1 : -1;
  const base = { eventId: id, act: plan.act, side, choice: null, open };

  if (plan.act === 'approach') {
    const spot = spotBehind(player, SPAWN_BEHIND) ?? straightBehind(player, SPAWN_BEHIND, side * 1.4);
    staged.current = {
      ...base,
      phase: 'arriving',
      figures: [{ cast: plan.cast, prop: plan.prop, lead: true, x: spot.x, z: spot.z, yaw: facingPoint(spot, player) }],
    };
    timer = setTimeout(arriveStaged, ARRIVE_BY_SECONDS * 1000);
    return true;
  }

  // The pickpocket is at the player's elbow; the others are down the walk.
  const spot = plan.behind ? spotBehind(player, plan.behind) : straightBehind(player, 1.3, side * 0.6);
  if (!spot) return false;
  const figures = [{
    cast: plan.cast, pose: plan.pose, flees: plan.flees, lead: true, x: spot.x, z: spot.z,
    yaw: plan.pose === 'lie' ? facingPoint(spot, player) + 1.3 : facingPoint(spot, player),
  }];
  // Bystanders stand round the far side of him, looking down.
  const away = facingPoint(player, spot);
  (plan.crowd ?? []).forEach((cast, index) => {
    const angle = away + (index - 1) * 1.05;
    const at = { x: spot.x + Math.sin(angle) * 1.5, z: spot.z + Math.cos(angle) * 1.5 };
    figures.push({ cast, x: at.x, z: at.z, yaw: facingPoint(at, spot) });
  });
  staged.current = { ...base, phase: 'waiting', turn: true, figures };
  timer = setTimeout(open, TURN_SECONDS * 1000);
  return true;
}

// The scene calls this when the speaker has reached the player.
export function arriveStaged() {
  const current = staged.current;
  if (current?.phase !== 'arriving') return;
  clearTimeout(timer);
  current.phase = 'waiting';
  current.open();
}

export function resolveStaged(eventId, choiceId) {
  if (eventId === 'scorcher') resolveScorcher(choiceId);
  const current = staged.current;
  if (current?.eventId !== eventId) return;
  current.phase = 'resolved';
  current.choice = choiceId;
}

export function clearStaged() {
  clearTimeout(timer);
  staged.current = null;
}
