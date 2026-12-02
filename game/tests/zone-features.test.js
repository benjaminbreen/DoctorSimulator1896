import test from 'node:test';
import assert from 'node:assert/strict';
import { zones } from '../src/world/zones.js';

// The scene-side registry (scene/ZoneFeatures.jsx) resolves these ids; the
// list itself lives with the zone so content stays in world data.
const KNOWN_FEATURES = [
  'dane-classroom',
  'backdrop',
  'street-surfaces',
  'street-dressing',
  'pedestrians',
  'dandies',
  'street-speaker',
  'park-gardener',
  'sailor-boy',
  'hotel-doormen',
  'street-police',
  'gapstow-bridge',
  'schist-outcrops',
  'rustic-shelters',
  'dairy-cottage',
  'arsenal',
  'menagerie',
  'pond-ducks',
  'street-wear',
  'street-ironwork',
  'ground-grime',
  'carousel',
  'swan-boat',
  'wheelman',
  'staged-event',
  'sheep-flock',
  'park-edging',
  'checkers-tables',
  'horseless-carriage',
  'horse-drawn-traffic',
  'pushcarts',
  'posted-npcs',
  'newspaper-stack',
  'lobby-staff',
  'pigeon-flock',
  'bees',
  'butterflies',
  'fireflies',
];

test('zone feature lists are unique and known', () => {
  for (const [id, zone] of Object.entries(zones)) {
    const features = zone.features ?? [];
    assert.equal(new Set(features).size, features.length, `${id} features unique`);
    for (const feature of features) {
      assert.ok(KNOWN_FEATURES.includes(feature), `${id}: unknown feature '${feature}'`);
    }
  }
  assert.ok(zones['central-park'].features.length >= 6, 'the park carries its set dressing');
});
