// What the world sounds like, place by place. Each frame Soundscape.jsx hands
// over a snapshot (zone, hour, listener, player, movers); this file keeps the
// layers for the current zone and schedules their sounds on the audio clock.
// The historical choices are listed in docs/soundscape.md for checking.

import {
  Emitter, audioNow, bank, engineRunning, setBusLevel, setListener, setReverbMix, sound, soundReady, soundscapeEngine,
} from './soundscape.js';
import { listAgents } from '../world/agents.js';
import { ROADS } from '../world/streetGrid.js';
import { constructedSurfaceAt } from '../world/constructedSurfaces.js';
import { pathsDistance, terrainHeight } from '../world/terrain.js';
import { POND_OUTLINE } from '../world/centralPark.js';
import { GREEN } from '../world/sheepFlock.js';

const LOOKAHEAD = 0.15;
const random = Math.random;
const pick = (list) => list[Math.floor(random() * list.length)];
const steer = (loop, rate) => {
  if (!loop) return;
  loop.rate = rate;
  loop.source?.playbackRate.setTargetAtTime(rate, audioNow(), 0.25);
};
const between = (a, b) => a + random() * (b - a);
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---- Time of day -------------------------------------------------------

// Wheeled traffic: thin before dawn, full from seven to seven.
function trafficLevel(hour) {
  if (hour < 5) return 0.18;
  if (hour < 7.5) return 0.18 + 0.82 * smooth(5, 7.5, hour);
  if (hour < 19) return 1;
  return 0.25 + 0.75 * (1 - smooth(19, 23.5, hour));
}

// Birds: a dawn chorus, a quieter day, a short evening song, then nothing.
function birdLevel(hour) {
  if (hour < 4.3 || hour > 20.6) return 0;
  if (hour < 5) return smooth(4.3, 5, hour);
  if (hour < 7) return 1;
  if (hour < 9) return 1 - 0.55 * smooth(7, 9, hour);
  if (hour < 18) return 0.45;
  if (hour < 20) return 0.45 + 0.2 * smooth(18, 19.5, hour);
  return 0.65 * (1 - smooth(20, 20.6, hour));
}

const nightLevel = (hour) => Math.max(smooth(20.4, 21.5, hour), 1 - smooth(3.5, 4.6, hour));

// ---- Wind --------------------------------------------------------------

function valueNoise(x) {
  const i = Math.floor(x);
  const f = x - i;
  const h = (n) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const u = f * f * (3 - 2 * f);
  return h(i) * (1 - u) + h(i + 1) * u;
}

// Gusts come from the south-west and cross the park at about 9 m/s, so the
// trees upwind answer first and the rustle travels past the listener.
const WIND = { x: 0.8, z: -0.6 };
function gust(x, z, t) {
  const phase = t * 0.12 - (x * WIND.x + z * WIND.z) / 75;
  const g = 0.65 * valueNoise(phase) + 0.35 * valueNoise(phase * 2.7 + 13);
  return Math.max(0, Math.min(1, (g - 0.25) / 0.65));
}

// ---- Surfaces ----------------------------------------------------------

const INDOOR_FLOORS = {
  'consulting-office': 'wood',
  'waiting-room': 'wood',
  'cattell-lab': 'wood',
  foyer: 'marble',
  'metropolitan-club-lobby': 'marble',
  'new-netherland-lobby': 'marble',
};

function outdoorSurface(x, z) {
  if (constructedSurfaceAt(x, z)) return 'stone';
  return pathsDistance(x, z) <= 0.2 ? 'gravel' : 'grass';
}

// 0 deep in the park, 1 on a street, for the reverb and the bird mix.
function streetness(x, z) {
  let nearest = Infinity;
  for (const road of ROADS) {
    const across = road.axis === 'z' ? z : x;
    const along = road.axis === 'z' ? x : z;
    const off = Math.max(road.lo - across, across - road.hi, 0) - 3.2;
    const beyond = Math.max(road.from - along, along - road.to, 0);
    nearest = Math.min(nearest, Math.hypot(Math.max(0, off), beyond));
  }
  return 1 - smooth(4, 30, nearest);
}

// ---- Footsteps ---------------------------------------------------------

const STEP_GAIN = { stone: 0.55, marble: 0.6, gravel: 0.5, grass: 0.32, wood: 0.5, carpet: 0.3 };
const stepBanks = {};
function stepBank(surface) {
  stepBanks[surface] ??= bank('footstep', 8, surface);
  return stepBanks[surface];
}

// ---- Horses and carriages ----------------------------------------------

const TEAMS = { hansom: 1, brougham: 2, omnibus: 2, horsecar: 2, utility: 2 };
const HEAVY = new Set(['omnibus', 'horsecar', 'utility']);

// One rig: its horses' hooves, its wheels, the harness, the odd snort.
// Positioned by the caller each frame; `muffle` for a rig heard indoors.
class HorseRig {
  constructor(type = 'hansom', { muffle = 0, gain = 1 } = {}) {
    this.type = type;
    this.horses = Array.from({ length: TEAMS[type] ?? 1 }, () => ({ phase: random() }));
    this.hooves = new Emitter({ ref: 3, send: 0.35, muffle, gain });
    this.wheels = new Emitter({ ref: 3.5, send: 0.3, muffle, gain: 0 });
    this.strikes = bank('hoofStrike', 10, 'setts');
    this.jingles = bank('harnessJingle', 5);
    this.snorts = bank('snort', 3);
    this.joints = type === 'horsecar' ? bank('railJoint', 3) : null;
    this.wheelLoop = this.wheels.loop(soundReady('wheelRumble', HEAVY.has(type) ? 7 : 3, { heavy: HEAVY.has(type), wheels: 4 }));
    this.gain = gain;
    this.next = audioNow() + random() * 0.3;
    this.stand = audioNow() + between(2, 6);
    this.travelled = 0;
    this.speed = 0;
  }

  place(hx, hz, yaw, speed, length = 3, dt = 0, y = 1.3) {
    this.hooves.at(hx, y, hz);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    this.wheels.at(hx - fx * (length * 0.6 + 1.2), y + 0.3, hz - fz * (length * 0.6 + 1.2));
    this.speed = speed;
    const rolling = smooth(0.08, 1.2, speed);
    this.wheels.level(rolling * (HEAVY.has(this.type) ? 0.45 : 0.3) * this.gain, 0.2);
    steer(this.wheelLoop, Math.min(1.6, Math.max(0.35, speed / 2.5)));
    if (this.joints) {
      // Rails come in lengths of about 9 m.
      this.travelled += speed * dt;
      if (this.travelled > 9) {
        this.travelled -= 9;
        this.wheels.play(this.joints.pick(), { gain: 0.6, rate: between(0.95, 1.05) });
      }
    }
  }

  schedule(now) {
    const speed = this.speed;
    if (speed < 0.15) {
      // Standing: a shifted hoof, a shake of the harness, a blow.
      if (now > this.stand) {
        const roll = random();
        if (roll < 0.5) this.hooves.play(this.strikes.pick(), { gain: 0.35, rate: between(0.85, 1) });
        else if (roll < 0.8) this.hooves.play(this.jingles.pick(), { gain: 0.4 });
        else this.hooves.play(this.snorts.pick(), { gain: 0.5, rate: between(0.9, 1.1) });
        this.stand = now + between(2.5, 8);
      }
      this.next = now;
      return;
    }
    const trot = speed > 2.3;
    // Stride frequency in Hz. A walk lands four separate beats; a trot two
    // diagonal pairs that strike a few milliseconds apart.
    const stride = trot ? 1.2 + 0.08 * speed : 0.75 * Math.sqrt(speed / 1.5);
    const beats = trot ? [0, 0.5] : [0, 0.25, 0.5, 0.75];
    while (this.next < now + LOOKAHEAD) {
      const period = 1 / stride;
      for (const horse of this.horses) {
        for (const beat of beats) {
          const at = this.next + ((beat + horse.phase * 0.08) % 1) * period;
          const count = trot ? 2 : 1;
          for (let k = 0; k < count; k += 1) {
            this.hooves.play(this.strikes.pick(), {
              when: at + k * between(0.004, 0.018),
              gain: between(0.45, 0.85) / Math.sqrt(this.horses.length) * (k ? 0.7 : 1),
              rate: between(0.93, 1.07),
            });
          }
          if (random() < (trot ? 0.12 : 0.05)) this.hooves.play(this.jingles.pick(), { when: at + 0.02, gain: 0.25 });
        }
      }
      this.next += period;
    }
  }

  dispose() {
    this.hooves.dispose();
    this.wheels.dispose();
  }
}

class MotorRig {
  constructor() {
    this.emitter = new Emitter({ ref: 3, send: 0.3 });
    this.loop = this.emitter.loop(soundReady('motorBeat', 5));
  }

  place(x, z, speed) {
    this.emitter.at(x, 1.4, z);
    this.emitter.level(0.35 + 0.4 * smooth(0, 3, speed), 0.2);
    steer(this.loop, 0.7 + Math.min(1, speed / 4) * 0.6);
  }

  schedule() {}

  dispose() {
    this.emitter.dispose();
  }
}

// ---- Outdoor layers ----------------------------------------------------

// Traffic up and down every street within reach: two sources per road, one
// each way along it from the nearest point, so a street sounds like a street.
const ROAD_WEIGHT = {
  'fifth-ave': 1, cps: 0.9, 'fifty-seventh': 0.8, 'madison-ave': 0.6, 'sixth-ave': 0.7,
  'fifty-eighth': 0.45, 'east-sixtieth': 0.35, 'east-sixty-first': 0.25, 'seventh-ave': 0.4,
};

class CityLayer {
  constructor() {
    const roar = [11, 29];
    this.roads = ROADS.map((road, index) => ({
      road,
      ends: [-1, 1].map((side) => {
        const emitter = new Emitter({ hrtf: false, ref: 10, send: 0.4, gain: 0 });
        emitter.loop(soundReady('cityRoar', roar[(index + (side > 0 ? 1 : 0)) % 2]), { rate: between(0.97, 1.03) });
        return { emitter, side };
      }),
    }));
    // The rest of Manhattan, south and east, and Sixth Avenue's far side.
    this.far = [[150, 650], [700, 150], [-250, 600]].map(([x, z], index) => {
      const emitter = new Emitter({ hrtf: false, ref: 200, send: 0.6, gain: 0 });
      emitter.loop(soundReady('cityRoar', roar[index % 2]), { rate: 0.9 });
      emitter.at(x, 10, z, 0);
      return emitter;
    });
  }

  update(world) {
    const { x, z } = world.listener;
    const traffic = trafficLevel(world.hour);
    for (const { road, ends } of this.roads) {
      const centre = (road.lo + road.hi) / 2;
      const along = road.axis === 'z' ? x : z;
      const nearest = Math.max(road.from, Math.min(road.to, along));
      for (const { emitter, side } of ends) {
        const at = Math.max(road.from, Math.min(road.to, nearest + side * 18));
        const px = road.axis === 'z' ? at : centre;
        const pz = road.axis === 'z' ? centre : at;
        const d = emitter.at(px, 2, pz, 0.4);
        emitter.level(d > 260 ? 0 : 0.075 * (ROAD_WEIGHT[road.id] ?? 0.4) * traffic, 0.6);
      }
    }
    for (const emitter of this.far) emitter.level(0.22 * traffic, 1);
  }

  dispose() {
    for (const { ends } of this.roads) for (const { emitter } of ends) emitter.dispose();
    for (const emitter of this.far) emitter.dispose();
  }
}

// Leaves in the nearest trees, each moved by the gust passing through it,
// a low wind under them, and the birds in those same trees.
class ParkLayer {
  constructor(trees) {
    this.trees = trees;
    this.near = [];
    this.leaves = [];
    this.wind = new Emitter({ flat: true, send: 0, gain: 0 });
    this.wind.loop(soundReady('windBed', 3));
    this.rustles = [5, 18, 31];
    this.birdEmitters = Array.from({ length: 6 }, () => new Emitter({ ref: 4, send: 0.35 }));
    this.birdIndex = 0;
    this.songs = {
      robin: bank('robinPhrase', 10),
      sparrow: bank('sparrowChirps', 8),
      dove: bank('doveCoo', 3),
      pigeon: bank('pigeonCoo', 4),
    };
    this.singers = [];
    this.lastSearch = -Infinity;
  }

  findNear(x, z) {
    const scored = [];
    for (const tree of this.trees) {
      const d = Math.hypot(tree.x - x, tree.z - z);
      if (d < 45) scored.push({ tree, d });
    }
    scored.sort((a, b) => a.d - b.d);
    this.near = scored.slice(0, 24).map((entry) => entry.tree);
  }

  updateLeaves(world, t) {
    // Keep up to five rustling trees, at least 7 m apart.
    const chosen = [];
    for (const tree of this.near) {
      if (chosen.length >= 5) break;
      if (chosen.every((other) => Math.hypot(other.x - tree.x, other.z - tree.z) > 7)) chosen.push(tree);
    }
    for (const leaf of this.leaves) {
      if (!chosen.includes(leaf.tree)) { leaf.emitter.dispose(1.5); leaf.gone = true; }
    }
    this.leaves = this.leaves.filter((leaf) => !leaf.gone);
    for (const tree of chosen) {
      if (this.leaves.some((leaf) => leaf.tree === tree)) continue;
      const emitter = new Emitter({ ref: 4, send: 0.2, gain: 0 });
      emitter.loop(soundReady('leafRustle', pick(this.rustles)), { rate: between(0.9, 1.1) });
      emitter.at(tree.x, tree.y + tree.h * 0.7, tree.z, 0);
      this.leaves.push({ tree, emitter });
    }
    const calm = 1 - 0.5 * nightLevel(world.hour);
    for (const leaf of this.leaves) {
      const g = gust(leaf.tree.x, leaf.tree.z, t);
      leaf.emitter.level(calm * (0.04 + 0.4 * g * g), 0.25);
    }
    const here = gust(world.listener.x, world.listener.z, t);
    this.wind.level(calm * (0.02 + 0.06 * here), 0.5);
  }

  updateBirds(world, now) {
    const activity = birdLevel(world.hour);
    const street = world.street;
    this.singers = this.singers.filter((singer) => singer.until > now && this.near.includes(singer.tree));
    const wanted = Math.round(activity * (street > 0.6 ? 4 : 7));
    while (this.singers.length < wanted && this.near.length) {
      // Sparrows and pigeons own the street; robins and doves the park.
      const roll = random();
      const species = street > 0.6
        ? (roll < 0.65 ? 'sparrow' : roll < 0.9 ? 'pigeon' : 'robin')
        : (roll < 0.45 ? 'robin' : roll < 0.75 ? 'sparrow' : roll < 0.9 ? 'dove' : 'pigeon');
      const tree = pick(this.near);
      this.singers.push({
        species, tree, until: now + between(20, 70), next: now + between(0.2, 4),
        perch: [tree.x + between(-1.5, 1.5), tree.y + tree.h * between(0.55, 0.9), tree.z + between(-1.5, 1.5)],
        rate: between(0.96, 1.04),
      });
    }
    for (const singer of this.singers) {
      if (singer.next > now + LOOKAHEAD) continue;
      const emitter = this.birdEmitters[this.birdIndex++ % this.birdEmitters.length];
      const [x, y, z] = singer.species === 'pigeon'
        ? [singer.perch[0], terrainHeight(singer.perch[0], singer.perch[2]) + 0.3, singer.perch[2]]
        : singer.perch;
      emitter.at(x, y, z, 0);
      const song = this.songs[singer.species].pick();
      if (!song) { singer.next = now + 1; continue; }
      emitter.play(song, { when: singer.next, rate: singer.rate, gain: singer.species === 'robin' ? 0.7 : 0.55 });
      const gap = { robin: [1, 3], sparrow: [1.5, 5], dove: [8, 20], pigeon: [5, 14] }[singer.species];
      singer.next += song.duration / singer.rate + between(...gap) / Math.max(0.4, activity);
    }
  }

  update(world, now) {
    const { x, z } = world.listener;
    if (now - this.lastSearch > 1) {
      this.lastSearch = now;
      this.findNear(x, z);
    }
    this.updateLeaves(world, now);
    this.updateBirds(world, now);
  }

  dispose() {
    for (const leaf of this.leaves) leaf.emitter.dispose();
    for (const emitter of this.birdEmitters) emitter.dispose();
    this.wind.dispose();
  }
}

function nearestOnOutline(x, z, outline) {
  let best = null;
  for (let i = 0; i < outline.length; i += 1) {
    const [ax, az] = outline[i];
    const [bx, bz] = outline[(i + 1) % outline.length];
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const px = ax + dx * t, pz = az + dz * t;
    const d = Math.hypot(px - x, pz - z);
    if (!best || d < best.d) best = { x: px, z: pz, d };
  }
  return best;
}

const POND_CENTRE = POND_OUTLINE.reduce((c, [x, z]) => [c[0] + x / POND_OUTLINE.length, c[1] + z / POND_OUTLINE.length], [0, 0]);

// The Pond and the sheep on their green, and the night's crickets and frogs.
class WaterAndFieldLayer {
  constructor() {
    this.shore = new Emitter({ ref: 2, send: 0.2 });
    this.laps = bank('lap', 8);
    this.nextLap = 0;
    this.ducks = new Emitter({ ref: 5, send: 0.35 });
    this.quacks = bank('duckQuacks', 5);
    this.nextDuck = audioNow() + between(5, 20);
    this.sheep = new Emitter({ ref: 6, send: 0.35 });
    this.bleats = bank('sheepBleat', 6);
    this.nextBleat = audioNow() + between(4, 15);
    this.frogs = Array.from({ length: 3 }, (_, i) => ({ emitter: new Emitter({ ref: 3, send: 0.35 }), next: 0, spot: (i * 0.29 + 0.1) % 1 }));
    this.plucks = bank('frogPluck', 4);
    this.crickets = Array.from({ length: 4 }, () => ({ emitter: new Emitter({ ref: 1.5, send: 0.25 }), next: 0, at: null }));
    this.chirps = bank('cricketChirp', 6);
  }

  update(world, now) {
    const { x, z } = world.listener;
    const night = nightLevel(world.hour);
    const shore = nearestOnOutline(x, z, POND_OUTLINE);
    if (shore.d < 45) {
      this.shore.at(shore.x, 0, shore.z, 0.3);
      while (this.nextLap < now + LOOKAHEAD) {
        this.nextLap = Math.max(this.nextLap, now) + between(0.35, 1.6);
        this.shore.play(this.laps.pick(), { when: this.nextLap, gain: between(0.35, 0.8), rate: between(0.85, 1.15) });
      }
    }
    if (shore.d < 90 && now > this.nextDuck && night < 0.5) {
      const t = between(0.25, 0.6);
      this.ducks.at(shore.x + (POND_CENTRE[0] - shore.x) * t, 0, shore.z + (POND_CENTRE[1] - shore.z) * t, 0);
      this.ducks.play(this.quacks.pick(), { gain: 0.45, rate: between(0.95, 1.05) });
      this.nextDuck = now + between(12, 50);
    }
    const toGreen = Math.hypot(x - GREEN.x, z - GREEN.z);
    if (toGreen < 140 && now > this.nextBleat && world.hour > 5.5 && world.hour < 20.5) {
      const a = random() * Math.PI * 2;
      this.sheep.at(GREEN.x + Math.cos(a) * GREEN.rx * random(), 0.7, GREEN.z + Math.sin(a) * GREEN.rz * random(), 0);
      this.sheep.play(this.bleats.pick(), { gain: 0.55, rate: between(0.9, 1.1) });
      // A bleat is often answered.
      this.nextBleat = now + (random() < 0.3 ? between(1, 3) : between(10, 35));
    }
    if (night > 0.05) {
      for (const frog of this.frogs) {
        if (shore.d > 120 || now < frog.next) continue;
        const [px, pz] = POND_OUTLINE[Math.floor(frog.spot * POND_OUTLINE.length)];
        frog.emitter.at(px, 0, pz, 0);
        frog.emitter.play(this.plucks.pick(), { gain: 0.5 * night, rate: between(0.95, 1.05) });
        frog.next = now + between(3, 14);
      }
      for (const cricket of this.crickets) {
        if (!cricket.at || Math.hypot(cricket.at[0] - x, cricket.at[1] - z) > 30) {
          const a = random() * Math.PI * 2, r = between(4, 22);
          const cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r;
          if (constructedSurfaceAt(cx, cz)) continue;
          cricket.at = [cx, cz];
          cricket.emitter.at(cx, terrainHeight(cx, cz) + 0.05, cz, 0);
          cricket.rate = between(0.94, 1.06);
          cricket.next = now + between(0, 2);
        }
        // About two chirps a second on a mild June night, never quite even.
        while (cricket.next < now + LOOKAHEAD) {
          cricket.emitter.play(this.chirps.pick(), { when: cricket.next, gain: 0.18 * night, rate: cricket.rate });
          cricket.next += between(0.42, 0.55) + (random() < 0.08 ? between(1, 5) : 0);
        }
      }
    }
  }

  dispose() {
    this.shore.dispose(); this.ducks.dispose(); this.sheep.dispose();
    for (const frog of this.frogs) frog.emitter.dispose();
    for (const cricket of this.crickets) cricket.emitter.dispose();
  }
}

// A steam train on an elevated line, heard now and then from the east side.
class DistantTrainLayer {
  constructor() {
    this.emitter = new Emitter({ hrtf: false, ref: 120, send: 0.8 });
    sound('distantElTrain', 17);
    this.next = audioNow() + between(60, 180);
  }

  update(world, now) {
    if (now < this.next) return;
    this.next = now + between(240, 420) / Math.max(0.3, trafficLevel(world.hour));
    this.emitter.at(620, 8, between(-100, 300), 0);
    this.emitter.play(sound('distantElTrain', 17), { gain: 0.5, rate: between(0.95, 1.05) });
  }

  dispose() {
    this.emitter.dispose();
  }
}

// The carriages and motor wagon the game actually drives, near enough to hear.
class TrafficLayer {
  constructor() {
    this.rigs = new Map();
  }

  update(world, now) {
    const { x, z } = world.listener;
    const seen = new Set();
    for (const agent of listAgents()) {
      const horse = agent.id.startsWith('horse-drawn-');
      const motor = agent.id.startsWith('carriage-');
      if (!horse && !motor) continue;
      const d = Math.hypot(agent.x - x, agent.z - z);
      if (d > 90) continue;
      seen.add(agent.id);
      let rig = this.rigs.get(agent.id);
      if (!rig) {
        const type = horse ? (agent.id.match(/hansom|brougham|omnibus|horsecar|utility|delivery/)?.[0] ?? 'hansom') : null;
        rig = motor ? new MotorRig() : new HorseRig(type === 'delivery' ? 'utility' : type);
        this.rigs.set(agent.id, rig);
      }
      const speed = Math.abs(agent.speed ?? 0);
      if (motor) rig.place(agent.x, agent.z, speed);
      else rig.place(agent.x, agent.z, agent.yaw ?? 0, speed, agent.length ?? 3, world.dt);
      rig.schedule(now);
    }
    for (const [id, rig] of this.rigs) {
      if (seen.has(id)) continue;
      rig.dispose();
      this.rigs.delete(id);
    }
  }

  dispose() {
    for (const rig of this.rigs.values()) rig.dispose();
  }
}

// Footsteps of the passers-by nearest the listener.
class PassersbyLayer {
  constructor() {
    this.voices = new Map();
  }

  update(world, now) {
    const { x, z } = world.listener;
    const near = [];
    for (const agent of listAgents()) {
      if (agent.kind !== 'pedestrian' || !agent.velocity) continue;
      const speed = Math.hypot(agent.velocity[0], agent.velocity[2] ?? agent.velocity[1]);
      if (speed < 0.3) continue;
      const d = Math.hypot(agent.x - x, agent.z - z);
      if (d < 16) near.push({ agent, d, speed });
    }
    near.sort((a, b) => a.d - b.d);
    const keep = new Set(near.slice(0, 6).map((entry) => entry.agent.id));
    for (const [id, voice] of this.voices) {
      if (!keep.has(id)) { voice.emitter.dispose(); this.voices.delete(id); }
    }
    for (const { agent, speed } of near.slice(0, 6)) {
      let voice = this.voices.get(agent.id);
      if (!voice) {
        voice = { emitter: new Emitter({ ref: 1.2, send: 0.3 }), next: now + random() * 0.5, light: between(0.75, 1.15) };
        this.voices.set(agent.id, voice);
      }
      voice.emitter.at(agent.x, terrainHeight(agent.x, agent.z) + 0.05, agent.z, 0.05);
      const surface = outdoorSurface(agent.x, agent.z);
      while (voice.next < now + LOOKAHEAD) {
        voice.next = Math.max(voice.next, now) + 0.7 / Math.max(0.6, speed) * between(0.95, 1.05);
        voice.emitter.play(stepBank(surface).pick(), { when: voice.next, gain: STEP_GAIN[surface] * 0.55, rate: voice.light * between(0.95, 1.05) });
      }
    }
  }

  dispose() {
    for (const voice of this.voices.values()) voice.emitter.dispose();
  }
}

// ---- Indoor layers -----------------------------------------------------

// The street through the windows: the town's roar, muffled by the sash, and
// now and then a cab clopping past below. Birds on the sill by day.
class WindowLayer {
  constructor(room) {
    this.windows = (room?.windowHoles ?? []).slice(0, 4).map((hole) => {
      const emitter = new Emitter({ ref: 2, send: 0.2, muffle: 0.55, gain: 0 });
      emitter.loop(soundReady('cityRoar', hole.id.length % 2 ? 29 : 11));
      const [px, py, pz] = hole.position;
      emitter.at(px + hole.normal[0] * 1.5, py, pz + hole.normal[2] * 1.5, 0);
      return { hole, emitter };
    });
    this.sill = new Emitter({ ref: 2, send: 0.15, muffle: 0.35 });
    this.sparrows = bank('sparrowChirps', 8);
    this.nextSparrow = audioNow() + between(10, 30);
    this.pass = null;
    this.nextPass = audioNow() + between(8, 25);
  }

  update(world, now) {
    if (!this.windows.length) return;
    const traffic = trafficLevel(world.hour);
    for (const { emitter } of this.windows) emitter.level(0.22 * traffic, 1);
    if (!this.pass && now > this.nextPass) {
      // A rig going by on the street outside one window wall.
      const { hole } = pick(this.windows);
      const tangent = [-hole.normal[2], 0, hole.normal[0]];
      const dir = random() < 0.5 ? 1 : -1;
      const type = random() < 0.7 ? 'hansom' : pick(['brougham', 'utility', 'omnibus']);
      this.pass = {
        rig: new HorseRig(type, { muffle: 0.6, gain: 0.8 }),
        origin: [hole.position[0] + hole.normal[0] * 9, hole.position[1] - 3, hole.position[2] + hole.normal[2] * 9],
        tangent, dir, s: -50, speed: type === 'hansom' ? between(2.6, 3.4) : between(1.6, 2.2),
      };
    }
    if (this.pass) {
      const p = this.pass;
      p.s += p.speed * world.dt;
      const s = p.s * p.dir;
      const hx = p.origin[0] + p.tangent[0] * s, hz = p.origin[2] + p.tangent[2] * s;
      p.rig.place(hx, hz, Math.atan2(p.tangent[0] * p.dir, p.tangent[2] * p.dir), p.speed, 3, world.dt, p.origin[1]);
      p.rig.schedule(now);
      if (p.s > 50) {
        p.rig.dispose();
        this.pass = null;
        this.nextPass = now + between(15, 60) / Math.max(0.15, traffic);
      }
    }
    if (now > this.nextSparrow && birdLevel(world.hour) > 0.1) {
      const { hole } = pick(this.windows);
      this.sill.at(hole.position[0] + hole.normal[0] * 0.6, hole.position[1] - 0.6, hole.position[2] + hole.normal[2] * 0.6, 0);
      this.sill.play(this.sparrows.pick(), { gain: 0.3, rate: between(0.96, 1.04) });
      this.nextSparrow = now + between(15, 60) / birdLevel(world.hour);
    }
  }

  dispose() {
    for (const { emitter } of this.windows) emitter.dispose();
    this.sill.dispose();
    this.pass?.rig.dispose();
  }
}

// A clock that is really in the room ticks, and strikes the hour.
class ClockLayer {
  constructor(room) {
    const clocks = (room?.furnitureBoxes ?? []).filter((item) => /clock/i.test(`${item.id} ${item.model ?? ''}`));
    this.clocks = clocks.slice(0, 2).map((item, index) => ({
      emitter: new Emitter({ ref: 0.8, send: 0.35 }),
      // A wall regulator beats seconds; a mantel clock beats twice as fast.
      beat: /mantel/i.test(`${item.id} ${item.model ?? ''}`) ? 0.5 : 1,
      position: item.position,
      next: audioNow() + index * 0.37,
      tock: false,
    }));
    for (const clock of this.clocks) clock.emitter.at(...clock.position, 0);
    sound('clockTick', 3, false);
    sound('clockTick', 9, true);
    sound('clockGong', 4);
    this.hour = null;
  }

  update(world, now) {
    const hour = Math.floor(world.hour);
    const struck = this.hour !== null && hour !== this.hour;
    this.hour = hour;
    for (const clock of this.clocks) {
      while (clock.next < now + LOOKAHEAD) {
        clock.emitter.play(clock.tock ? sound('clockTick', 9, true) : sound('clockTick', 3, false), { when: clock.next, gain: 0.35 });
        clock.tock = !clock.tock;
        clock.next += clock.beat;
      }
      if (struck) {
        const count = hour % 12 || 12;
        for (let k = 0; k < count; k += 1) clock.emitter.play(sound('clockGong', 4), { when: now + 0.6 + k * 1.7, gain: 0.5 });
      }
    }
  }

  dispose() {
    for (const clock of this.clocks) clock.emitter.dispose();
  }
}

// A housefly that comes in through an open sash on a June day, wanders,
// settles, and goes. Rare on purpose.
class FlyLayer {
  constructor(room) {
    const size = room?.floor?.size ?? [5, 0.1, 5];
    const centre = room?.floor?.position ?? [0, 0, 0];
    this.box = { x: centre[0], z: centre[2], hx: size[0] / 2 - 0.4, hz: size[2] / 2 - 0.4, y: centre[1] };
    this.emitter = new Emitter({ ref: 0.25, rolloff: 1.4, send: 0.15, gain: 0 });
    const c = this.emitter.context;
    this.osc = c.createOscillator();
    this.osc.type = 'sawtooth';
    this.osc.frequency.value = 190;
    this.wobble = c.createOscillator();
    this.wobble.frequency.value = 7;
    const depth = c.createGain();
    depth.gain.value = 6;
    this.wobble.connect(depth).connect(this.osc.frequency);
    const tone = c.createBiquadFilter();
    tone.type = 'bandpass';
    tone.frequency.value = 900;
    tone.Q.value = 0.6;
    this.osc.connect(tone).connect(this.emitter.input);
    this.osc.start();
    this.wobble.start();
    this.state = 'away';
    this.until = audioNow() + between(90, 240);
    this.pos = [this.box.x, this.box.y + 1.6, this.box.z];
    this.target = this.pos.slice();
  }

  update(world, now) {
    const day = world.hour > 8 && world.hour < 19;
    if (now > this.until) {
      if (this.state === 'away' && day) { this.state = 'flying'; this.until = now + between(4, 9); }
      else if (this.state === 'flying') {
        const leave = random() < 0.25;
        this.state = leave ? 'away' : 'resting';
        this.until = now + (leave ? between(120, 300) : between(2, 7));
      } else if (this.state === 'resting') { this.state = 'flying'; this.until = now + between(3, 8); }
      else this.until = now + 60;
    }
    const flying = this.state === 'flying';
    this.emitter.level(flying ? 0.07 : 0, flying ? 0.05 : 0.02);
    if (!flying) return;
    if (Math.hypot(this.target[0] - this.pos[0], this.target[2] - this.pos[2]) < 0.3 || random() < world.dt * 0.5) {
      this.target = [this.box.x + between(-this.box.hx, this.box.hx), this.box.y + between(0.9, 2.4), this.box.z + between(-this.box.hz, this.box.hz)];
    }
    const step = Math.min(1, world.dt * 1.8);
    for (let i = 0; i < 3; i += 1) this.pos[i] += (this.target[i] - this.pos[i]) * step + between(-0.02, 0.02);
    this.emitter.at(...this.pos, 0.05);
    this.osc.frequency.setTargetAtTime(180 + between(0, 25), now, 0.08);
  }

  dispose() {
    this.emitter.dispose(0.1);
    setTimeout(() => { this.osc.stop(); this.wobble.stop(); }, 300);
  }
}

// Near-silence still has a floor: a building's air, the town through brick.
class RoomToneLayer {
  constructor() {
    this.emitter = new Emitter({ flat: true, send: 0, gain: 0.035, muffle: 0.3 });
    this.emitter.loop(soundReady('windBed', 3));
  }

  update() {}

  dispose() {
    this.emitter.dispose();
  }
}

// ---- The player's own feet ---------------------------------------------

// Steps land where the avatar's heels do: the walk cycle puts them at about
// these two points of gaitPhase (see walkStop.js).
const CONTACTS = [0.3, 0.79];

class PlayerStepsLayer {
  constructor(zone) {
    this.zone = zone;
    // The camera is a few metres back; ref 3 keeps the steps at the level of
    // one's own feet rather than someone else's.
    this.emitter = new Emitter({ ref: 3, send: 0.3, gain: 1.6 });
    this.phase = null;
    this.distance = 0;
    this.wasGrounded = true;
  }

  step(world, gain = 1) {
    const p = world.player;
    const surface = INDOOR_FLOORS[this.zone] ?? outdoorSurface(p.x, p.z);
    this.emitter.play(stepBank(surface).pick(), {
      gain: (STEP_GAIN[surface] ?? 0.5) * gain * (p.running ? 1.25 : 0.9), rate: between(0.94, 1.04),
    });
  }

  update(world) {
    const p = world.player;
    if (!p) return;
    this.emitter.at(p.x, p.y + 0.05, p.z, 0);
    const speed = Math.hypot(p.vx, p.vz);
    if (p.grounded && !this.wasGrounded) this.step(world, 1.4);
    this.wasGrounded = p.grounded;
    if (!p.grounded || speed < 0.25) { this.phase = p.gaitPhase ?? null; return; }
    if (p.gaitPhase != null && this.phase != null && p.gaitPhase !== this.phase) {
      const from = this.phase, to = p.gaitPhase;
      for (const contact of CONTACTS) {
        const crossed = from <= to ? from < contact && contact <= to : from < contact || contact <= to;
        if (crossed) this.step(world);
      }
    } else if (p.gaitPhase == null) {
      // No avatar (first person): a step every 0.85 m.
      this.distance += speed * world.dt;
      if (this.distance > 0.85) { this.distance = 0; this.step(world); }
    }
    this.phase = p.gaitPhase ?? null;
  }

  dispose() {
    this.emitter.dispose();
  }
}

// ---- Zones -------------------------------------------------------------

const ROOM_REVERB = {
  'consulting-office': 'office',
  'waiting-room': 'room',
  'cattell-lab': 'lab',
  foyer: 'foyer',
  'metropolitan-club-lobby': 'hall',
  'new-netherland-lobby': 'hall',
};

// Zones with their own sound design (the lecture plays its recording).
const SILENT_ZONES = new Set(['dane-hall']);

const current = { zone: null, layers: [], room: null };

function build(world) {
  const layers = buildAll(world);
  // scripts/listen.mjs can record one layer at a time to set levels.
  const only = world.onlyLayers;
  if (!only) return layers;
  return layers.filter((layer) => {
    if (only.includes(layer.constructor.name)) return true;
    layer.dispose();
    return false;
  });
}

function buildAll(world) {
  const { zone } = world;
  if (SILENT_ZONES.has(zone)) return [];
  if (world.outdoor) {
    return [
      new CityLayer(), new ParkLayer(world.trees ?? []), new WaterAndFieldLayer(), new DistantTrainLayer(),
      new TrafficLayer(), new PassersbyLayer(), new PlayerStepsLayer(zone),
    ];
  }
  const homely = zone === 'consulting-office' || zone === 'waiting-room';
  return [
    new RoomToneLayer(), new WindowLayer(world.room), new ClockLayer(world.room),
    ...(homely ? [new FlyLayer(world.room)] : []),
    new PassersbyLayer(), new PlayerStepsLayer(zone),
  ];
}

function clear() {
  for (const layer of current.layers) layer.dispose();
  current.layers = [];
}

export function updateAmbience(world) {
  if (!soundscapeEngine() || !engineRunning()) return;
  const now = audioNow();
  if (world.zone !== current.zone || world.room !== current.room) {
    clear();
    current.zone = world.zone;
    current.room = world.room;
    current.pending = true;
    setBusLevel(0, 0.05);
  }
  if (world.loading) return;
  if (current.pending) {
    // Building the zone's buffers takes a moment; do it after the zone is up.
    current.pending = false;
    current.layers = build(world);
    setBusLevel(1, 1.2);
  }
  const l = world.listener;
  setListener(l.x, l.y, l.z, l.fx, l.fy, l.fz, l.ux, l.uy, l.uz);
  world.street = world.outdoor ? streetness(l.x, l.z) : 0;
  if (world.outdoor) setReverbMix({ park: 1 - world.street, street: world.street });
  else setReverbMix({ [ROOM_REVERB[world.zone] ?? 'room']: 1 });
  // A card or the pause holds the world but should not cut it dead; a
  // consultation keeps the room and sets the street back a little.
  setBusLevel(world.paused ? 0.35 : world.consultation ? 0.6 : 1, 0.4);
  for (const layer of current.layers) layer.update(world, now);
}

export function stopAmbience() {
  clear();
  current.zone = null;
  current.room = null;
}
