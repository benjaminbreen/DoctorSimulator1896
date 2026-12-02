// Zone registry: every travel destination pairs a blueprint with a lighting
// config. Exterior zones can add authored layout items and a water body.

import consultingBlueprint from './consulting-office.blueprint.json' with { type: 'json' };
import consultingLighting from './consulting-office.lighting.json' with { type: 'json' };
import waitingBlueprint from './waiting-room.blueprint.json' with { type: 'json' };
import waitingLighting from './waiting-room.lighting.json' with { type: 'json' };
import foyerBlueprint from './foyer.blueprint.json' with { type: 'json' };
import foyerLighting from './foyer.lighting.json' with { type: 'json' };
import labBlueprint from './cattell-lab.blueprint.json' with { type: 'json' };
import labLighting from './cattell-lab.lighting.json' with { type: 'json' };
import metClubBlueprint from './metropolitan-club-lobby.blueprint.json' with { type: 'json' };
import metClubLighting from './metropolitan-club-lobby.lighting.json' with { type: 'json' };
import newNetherlandBlueprint from './new-netherland-lobby.blueprint.json' with { type: 'json' };
import newNetherlandLighting from './new-netherland-lobby.lighting.json' with { type: 'json' };
import parkBlueprint from './central-park.blueprint.json' with { type: 'json' };
import parkLighting from './central-park.lighting.json' with { type: 'json' };
import {
  parkItems,
  PARK_MOTION_AFFORDANCES,
  POND_OUTLINE,
  WATER_LEVEL,
} from './centralPark.js';
import { groundCoverItems, buildGroundCover } from './groundCover.js';
import { streetItems, INTERIOR_BUILDINGS } from './streetGrid.js';
import { PARK_TRAVERSAL, PARK_TRAVERSAL_ITEMS } from './parkTraversal.js';
import { STREET_ROOF_ITEMS, STREET_ROOF_LADDERS } from './roofTraversal.js';
import { generateInterior, interiorEntryTransitions, interiorSpec, interiorZoneId } from './interiors.js';
import {
  bookcase, vaseOfFlowers, fallenPetals, labeledBottle, reagentBottleRack, opiumPipe,
  screen, deskSet, hatStand,
} from './furnishings.js';
import { labBench } from './instruments.js';
import { daneHall, notebookTransition } from './daneHall.js';
import { cattellLabItems } from './cattellLab.js';
import { lobbyItems } from './lobby.js';
import { metClubLobbyItems } from './metClubLobby.js';
import { newNetherlandLobbyItems } from './newNetherlandLobby.js';
import { blueprintMouldings, friezeBand, ceilingPanel } from './mouldings.js';

// The practice is upstairs in a building on Central Park South: the foyer's
// street door opens there. Its windows face north over the park, so the
// rooms see the real city, captured from that building's place in the map.
const PRACTICE_BUILDING = streetItems.find((item) => item.id === 'cps-south-b-7');
const practiceOutlook = (anchor, storey, wallNormal) => ({
  building: PRACTICE_BUILDING, anchor, storey, wallNormal,
});

export const zones = {
  'dane-hall': daneHall,
  'consulting-office': {
    extraTransitions: [notebookTransition],
    blueprint: consultingBlueprint,
    lighting: consultingLighting,
    // A consulting room is a working room: Venetian blinds and shades, not
    // the parlor's lace and drapery. `interior` here only dresses the
    // windows — no `building`, so the view stays the procedural sky.
    interior: { wealth: 'middling', role: 'office', seed: 41 },
    // First floor up; the window wall is the room's north wall.
    outlook: practiceOutlook([0, 1.9, -5.25], 4.5, [0, 0, -1]),
    // The filled bookcase is built in code because its boards and books are
    // not worth hand-authoring as JSON. It stands against the west party wall
    // south of the chimney breast.
    extraItems: [
      { id: 'harvard-notebook', kind: 'furniture', position: [-0.84, 1.08, 6.15], size: [0.25, 0.035, 0.33], color: '#354539', collider: false },
      { id: 'harvard-notebook-label', kind: 'wallArt', artTexture: '/textures/dane-hall/notebook.webp', moulding: 'none', pitch: -Math.PI / 2, position: [-0.84, 1.100, 6.15], size: [0.25, 0.33, 0.002], collider: false },
      ...bookcase('bookcase-west', -3.65, 3.1, Math.PI / 2, { height: 2.4, width: 2.2, depth: 0.4 }),
      // The working furniture of a general practice: the desk in use, test
      // types on the pier between the windows where the patient's chair faces
      // them, a screen to undress behind at the head of the couch, and jars
      // on the instrument cabinet. The desk top is 0.913m.
      ...deskSet('desk-set', -0.3, 0.913, -2.95),
      { id: 'test-types', kind: 'wallArt', art: 'test-types', position: [0, 1.7, -5.02], size: [0.42, 0.84, 0.04], yaw: 0, moulding: 'ebony', mount: 0.015, frameRail: 0.03, collider: false },
      ...screen('exam-screen', 3.6, -1.45, -Math.PI / 2, { leafWidth: 0.5, panel: '#6f7258', frame: '#2f2216' }),
      ...hatStand('hat-stand', 3.45, 4.55),
      // Label-out toward the room, which is west.
      ...[
        labeledBottle('cabinet-jar-a', 3.5, 1.152, -3.45, { labelText: 'SPT. VINI', liquid: '#d8d4c8', height: 0.24, radius: 0.065 }),
        labeledBottle('cabinet-jar-b', 3.5, 1.152, -2.6, { labelText: 'ACID. CARBOL.', liquid: '#c9a9a0', height: 0.2, radius: 0.05 }),
        labeledBottle('cabinet-jar-c', 3.55, 1.152, -2.35, { labelText: 'TINCT. IODI', liquid: '#4a2410', height: 0.14, radius: 0.04 }),
      ].flat().map((item) => ({ ...item, yaw: -Math.PI / 2 })),
      // The study behind the portière: a working bench under the sconce with
      // the dispensary glass turned label-out, shelving on the party wall,
      // and the pipe on the side table by the east wall.
      ...labBench('study-bench', -1.7, 8.9, 0, { length: 2.4 }),
      ...bookcase('bookcase-study', -0.33, 7.7, -Math.PI / 2, { height: 2.1, width: 1.7, depth: 0.35, seed: 7 }),
      ...reagentBottleRack('study-rack', -1.1, 0.9, 9.05, { columns: 5, seed: 23 }).map((item) => ({ ...item, yaw: Math.PI })),
      ...labeledBottle('study-bottle-a', -0.75, 0.9, 8.8, { labelText: 'LAUDANUM', liquid: '#5a2f14', height: 0.16 }).map((item) => ({ ...item, yaw: Math.PI })),
      ...labeledBottle('study-bottle-b', -1.55, 0.9, 8.75, { labelText: 'TINCTURE', liquid: '#7a6b3a', height: 0.13 }).map((item) => ({ ...item, yaw: Math.PI })),
      ...opiumPipe('study-pipe', -0.55, 1.059, 6.2, { yaw: -1.0 }).map((item) => ({
        ...item,
        // E opens the examination; smoking is the one action it offers, so the
        // pipe is looked at before it is used. The ritual hides this copy while
        // its own is in the player's hand — see OpiumRitual's `hideGroup`.
        affordance: {
          kind: 'examine',
          verb: 'Examine',
          name: 'the opium pipe',
          subject: 'opium-pipe',
          span: 0.34,
        },
      })),
      ...blueprintMouldings(consultingBlueprint, {
        trim: consultingLighting.materials.trim,
        ceiling: consultingLighting.materials.ceiling,
        // A doctor's consulting room is a room for show: dado like the parlor.
        dado: true,
      }),
      ...friezeBand(consultingBlueprint, {
        wall: consultingLighting.materials.wall,
        ceiling: consultingLighting.materials.ceiling,
      }),
      ...ceilingPanel(consultingBlueprint, { ceiling: consultingLighting.materials.ceiling, inset: 1.1 }),
    ],
  },
  // The room patients sit in is dressed to be seen: the full parlor layers.
  'waiting-room': {
    blueprint: waitingBlueprint,
    lighting: waitingLighting,
    interior: { wealth: 'grand', role: 'parlor', seed: 17 },
    outlook: practiceOutlook([0, 2.0, -6.0], 4.5, [0, 0, -1]),
    // A room for show gets the dado as well. The vase stands on the centre
    // table: `Table_02` is 1.0588m to its top.
    extraItems: [
      ...vaseOfFlowers('vase', -0.22, 1.0588, 0.76).map((item) => ({
        ...item,
        // The bouquet stands well above the vase body, so the examination
        // frames the flowers rather than the glass they are in.
        affordance: {
          kind: 'examine',
          verb: 'Examine',
          name: 'the flowers',
          subject: 'waiting-room-flowers',
          focus: [0, 0.2, 0],
          span: 0.3,
        },
      })),
      ...fallenPetals('vase-petals', -0.14, 1.0588, 0.68, { seed: 11 }),
      ...blueprintMouldings(waitingBlueprint, {
        trim: waitingLighting.materials.trim,
        ceiling: waitingLighting.materials.ceiling,
        dado: true,
      }),
      ...friezeBand(waitingBlueprint, {
        wall: waitingLighting.materials.wall,
        ceiling: waitingLighting.materials.ceiling,
      }),
      ...ceilingPanel(waitingBlueprint, { ceiling: waitingLighting.materials.ceiling, inset: 1.4 }),
    ],
  },
  // The shared office-building lobby: a street vestibule, porter station,
  // stone dado and rear elevator bank. It has no domestic window dressing.
  foyer: {
    blueprint: foyerBlueprint,
    lighting: foyerLighting,
    outlook: practiceOutlook([0, 1.55, 7.75], 0, [0, 0, 1]),
    extraItems: lobbyItems(foyerBlueprint),
    features: ['dandies', 'lobby-staff'],
  },
  // The Metropolitan Club's main hall: marble double stair, balcony landing,
  // stained glass, coffered ceiling. Blocked out from photographs of the
  // Stanford White interior; ornament still to come.
  'metropolitan-club-lobby': {
    blueprint: metClubBlueprint,
    lighting: metClubLighting,
    extraItems: metClubLobbyItems(metClubBlueprint),
    features: ['dandies', 'street-speaker', 'lobby-staff'],
  },
  // The New Netherland Hotel's lobby: a Romanesque palm court with Dutch
  // blue tile, Numidian red marble, and electric light. Composed from the
  // hotel's postcard and 1893 press descriptions; ornament still to come.
  'new-netherland-lobby': {
    blueprint: newNetherlandBlueprint,
    lighting: newNetherlandLighting,
    extraItems: newNetherlandLobbyItems(newNetherlandBlueprint),
    features: ['hotel-doormen', 'dandies', 'lobby-staff'],
  },
  // Cattell's laboratory. A working room, so the windows take plain shades
  // and nothing else, and the walls are distempered plaster rather than
  // paper: `role: 'service'` and no frieze.
  'cattell-lab': {
    blueprint: labBlueprint,
    lighting: labLighting,
    interior: { wealth: 'middling', role: 'service', seed: 7 },
    extraItems: cattellLabItems(labBlueprint, labLighting),
  },
  'central-park': {
    blueprint: parkBlueprint,
    lighting: parkLighting,
    extraItems: [...parkItems, ...streetItems, ...PARK_TRAVERSAL_ITEMS, ...STREET_ROOF_ITEMS, ...groundCoverItems],
    extraTransitions: interiorEntryTransitions(INTERIOR_BUILDINGS),
    water: { outline: POND_OUTLINE, level: WATER_LEVEL },
    motionAffordances: [...PARK_MOTION_AFFORDANCES, ...PARK_TRAVERSAL, ...STREET_ROOF_LADDERS],
    // Set dressing, resolved by scene/ZoneFeatures.jsx.
    features: [
      'backdrop',
      'street-surfaces',
      'street-dressing',
      'street-wear',
      'street-ironwork',
      'ground-grime',
      'pedestrians',
      'dandies',
      'street-speaker',
      'park-gardener',
      'sailor-boy',
      'wheelman',
      'staged-event',
      'hotel-doormen',
      'street-police',
      'posted-npcs',
      'newspaper-stack',
      'gapstow-bridge',
      'schist-outcrops',
      'rustic-shelters',
      'dairy-cottage',
      'arsenal',
      'menagerie',
      'carousel',
      'swan-boat',
      'sheep-flock',
      'pond-ducks',
      'park-edging',
      'checkers-tables',
      'horseless-carriage',
      'horse-drawn-traffic',
      'pushcarts',
      'pigeon-flock',
      'bees',
      'butterflies',
      'fireflies',
    ],
  },
};

const interiorIndex = new Map(INTERIOR_BUILDINGS.map((building) => [interiorZoneId(building.id), building]));

// The park zone is rebuilt when the grass tuning moves, but cached per
// setting: GameCanvas memoises on zone identity, so a fresh object every
// call would re-derive the room every render.
let parkKey = '';
let parkZone = zones['central-park'];

function parkWithCover(values) {
  const key = `${values?.tuftAmount ?? 1}|${values?.tuftSize ?? 1}`;
  if (key !== parkKey) {
    parkKey = key;
    parkZone = {
      ...zones['central-park'],
      extraItems: [...parkItems, ...streetItems, ...PARK_TRAVERSAL_ITEMS, ...STREET_ROOF_ITEMS, ...buildGroundCover(values)],
    };
  }
  return parkZone;
}

// Static zones by id, or a generated interior. `values` feeds the interior
// scale/density tuning and the park's grass scatter; generation is
// deterministic per building.
export function getZone(id, values) {
  if (id === 'central-park') return parkWithCover(values);
  if (zones[id]) return zones[id];
  const building = interiorIndex.get(id);
  if (!building) return null;
  // Cached like the park: a new zone each call rebuilt the room, and with it
  // the furniture meshes, on every render of GameCanvas.
  const { size } = interiorSpec(building);
  const key = `${id}|${values?.[`interiorScale${size}`] ?? 1}|${values?.interiorDensity ?? 1}`;
  if (!generatedZones.has(key)) generatedZones.set(key, generateInterior(building, values));
  return generatedZones.get(key);
}
const generatedZones = new Map();
