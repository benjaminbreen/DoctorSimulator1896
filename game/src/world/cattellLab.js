// What stands in Cattell's laboratory, and where.
//
// The room is laid out the way the testing programme ran it. A freshman came
// in at the corridor door, sat at the testing table nearest it, and was taken
// through the ten measurements in order; the timing apparatus stood on its
// own bench away from the traffic, because a chronoscope knocked out of level
// reads wrong and has to be recalibrated against a falling weight.
//
// Bench height is 0.9m throughout, so anything standing on one is placed at
// that height and nothing has to be measured twice.

import {
  labBench,
  labStool,
  dynamometer,
  movementRail,
  aesthesiometer,
  algometer,
  liftedWeights,
  hippChronoscope,
  reactionKey,
  colourWheel,
  lineBisector,
  secondsPendulum,
  cardRack,
  kymograph,
  tachistoscope,
  inductionCoil,
  tuningForks,
  batteryJars,
  pendantLamp,
} from './instruments.js';
import { bookcase } from './furnishings.js';
import { blueprintMouldings } from './mouldings.js';

const BENCH = 0.9;
// Benches oiled and darkened by use, not fresh deal.
const BENCH_FINISH = { finishTint: '#8a6a48' };

export function cattellLabItems(blueprint, lighting) {
  const { width: W, depth: D, ceiling: H } = blueprint.dimensions;
  const wx = -W / 2 + 0.15;
  const ex = W / 2 - 0.15;
  const nz = -D / 2 + 0.25;
  const items = [];
  const add = (list) => items.push(...list);

  // Benches: two under the windows, one down each party wall, and an island
  // across the middle of the room.
  add(labBench('bench-window-w', -2.2, nz + 0.42, 0, { ...BENCH_FINISH, length: 3.4 }));
  add(labBench('bench-window-e', 2.2, nz + 0.42, 0, { ...BENCH_FINISH, length: 3.4 }));
  add(labBench('bench-east', ex - 0.4, -0.6, Math.PI / 2, { ...BENCH_FINISH, length: 4.4 }));
  add(labBench('bench-west', wx + 0.4, -1.4, Math.PI / 2, { ...BENCH_FINISH, length: 3.2 }));
  add(labBench('bench-island', 0, 2.2, 0, { ...BENCH_FINISH, length: 3.0, depth: 0.9 }));

  // Timing apparatus, on the east bench and out of the walking line. The
  // chronoscope, its key, and the battery and coil that drive them.
  const chronoscope = hippChronoscope('chronoscope', ex - 0.5, BENCH, -1.6, -Math.PI / 2);
  chronoscope[0] = {
    ...chronoscope[0],
    affordance: {
      verb: 'Use',
      name: 'the Hipp chronoscope',
      kind: 'instrument',
      instrument: 'reaction-chronoscope',
      group: 'chronoscope',
    },
  };
  add(chronoscope);
  add(reactionKey('reaction-key', ex - 0.55, BENCH, -1.05, -Math.PI / 2));
  add(batteryJars('battery', ex - 0.5, BENCH, 0.6, -Math.PI / 2));
  const coil = inductionCoil('coil', ex - 0.5, BENCH, 1.5, -Math.PI / 2);
  coil[0] = {
    ...coil[0],
    affordance: {
      verb: 'Use',
      name: 'the induction coil',
      kind: 'instrument',
      instrument: 'induction-coil',
      group: 'coil',
    },
  };
  add(coil);

  // Recording and stimulus apparatus on the west bench.
  add(kymograph('kymograph', wx + 0.5, BENCH, -2.5));
  // The one piece wired for instrument mode so far. The affordance rides on
  // the item the player can reach — the foot of the frame.
  const tach = tachistoscope('tachistoscope', wx + 0.55, BENCH, -1.1, Math.PI / 2);
  tach[0] = {
    ...tach[0],
    affordance: {
      verb: 'Use',
      name: 'the tachistoscope',
      kind: 'instrument',
      instrument: 'tachistoscope',
      // Every item whose id starts with this belongs to the piece, so the room
      // copy can be taken down while the working copy is standing in for it.
      group: 'tachistoscope',
    },
  };
  add(tach);
  add(tuningForks('forks', wx + 0.5, BENCH, -0.1, Math.PI / 2));
  const wheel = colourWheel('colour-wheel', -2.2, BENCH, nz + 0.42, 0);
  wheel[0] = {
    ...wheel[0],
    affordance: {
      verb: 'Use',
      name: 'the colour wheel',
      kind: 'instrument',
      instrument: 'colour-wheel',
      group: 'colour-wheel',
    },
  };
  add(wheel);

  // The testing table itself: the ten measurements in the order they were
  // taken, left to right along the island.
  add(dynamometer('dynamometer', -1.15, BENCH, 2.0));
  add(movementRail('movement-rail', -0.35, BENCH, 2.25));
  add(aesthesiometer('aesthesiometer', 0.45, BENCH, 2.0));
  add(algometer('algometer', 0.95, BENCH, 2.35));
  add(liftedWeights('weights', 1.35, BENCH, 2.0));
  add(lineBisector('line-bisector', 0.1, BENCH, 1.9));
  add(cardRack('card-rack', -1.3, BENCH, 2.45));

  // Under the window, where the subject sits to judge ten seconds.
  const pendulum = secondsPendulum('pendulum', 3.25, BENCH, nz + 0.42, 0);
  pendulum[0] = {
    ...pendulum[0],
    affordance: {
      verb: 'Use',
      name: 'the seconds pendulum',
      kind: 'instrument',
      instrument: 'seconds-pendulum',
      group: 'pendulum',
    },
  };
  add(pendulum);

  // Stools: two at the island, one at each working bench.
  add(labStool('stool-island-w', -0.8, 3.05));
  add(labStool('stool-island-e', 0.6, 3.05));
  add(labStool('stool-east', ex - 1.3, -1.0));
  add(labStool('stool-west', wx + 1.3, -1.9));

  // A case of journals and the recording books.
  add(bookcase('lab-case', wx + 0.35, 3.4, Math.PI / 2, { height: 2.2, width: 1.8, depth: 0.36 }));

  // Three pendants down the middle of the room, matching the light markers.
  for (const z of [-3.4, 0.4, 4.0]) {
    add(pendantLamp(`pendant-${z}`, 0, H, z, { drop: 0.85 }));
  }

  // Plain joinery: skirting, a chair rail over an oil-painted dado, a picture
  // rail and a cornice. No frieze; above the dado the wall is distemper.
  add(
    blueprintMouldings(blueprint, {
      trim: lighting.materials.trim,
      ceiling: lighting.materials.ceiling,
      dado: true,
      dadoPaint: '#5d6655',
      pictureRail: 3.5,
    }),
  );

  // A broad slate on the corridor wall for the day's series and chronoscope
  // constants. The image is a plausible reconstruction from Cattell's 1890
  // test list, not a transcription of a surviving board.
  const sz = D / 2 - 0.16;
  items.push({
    id: 'cattell-blackboard',
    kind: 'wallArt',
    art: 'blackboard',
    artTexture: '/textures/cattell-lab/cattell-blackboard-1896.png',
    position: [-1.25, 2.05, sz - 0.025],
    size: [4.35, 1.9, 0.06],
    yaw: Math.PI,
    moulding: 'walnut',
    mount: 0,
    collider: false,
  });

  // Cattell's intellectual company, in period photographs: Galton's mental
  // measurement, Spencer's evolutionary synthesis, and James's psychology.
  const portraits = [
    ['francis-galton', 2.88, 0.4, '/textures/cattell-lab/francis-galton-c1890.jpg'],
    ['herbert-spencer', 2.2, 0.52, '/textures/cattell-lab/herbert-spencer-1889.jpg'],
    ['william-james', 1.52, 0.44, '/textures/cattell-lab/william-james-1890s.jpg'],
  ];
  for (const [id, y, width, artTexture] of portraits) {
    items.push({
      id: `portrait-${id}`,
      kind: 'wallArt',
      art: 'portrait',
      artTexture,
      position: [1.45, y, sz - 0.02],
      size: [width, 0.58, 0.06],
      yaw: Math.PI,
      moulding: 'victorian-brass',
      frameStyle: 'victorian-brass',
      frameRail: 0.05,
      mount: 0.025,
      collider: false,
    });
  }

  return items;
}
