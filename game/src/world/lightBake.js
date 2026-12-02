// Baked bounce light for a room's shell: floor, walls and ceiling.
//
// The live lights give direct light and the sun patch. What they cannot give
// is light that has come off another surface: the glow a sunlit floor throws
// up the walls, skylight falling off away from the windows, corners and the
// space under furniture going dark. This computes that once, when the room
// loads, by tracing rays against the room's boxes. Pure arithmetic, so it runs
// in a worker (scene/lightBakeWorker.js) and can be tested.
//
// Two layers come back: `day` (skylight through the windows plus the bounce
// of skylight and sun) and `gas` (the bounce of the gas fixtures). The scene
// mixes them by time of day, so neither needs re-baking as the hour changes.

const TEXELS_PER_METRE = 5;
const BOUNCE_RAYS = 40;
const SKY_SAMPLES = 16;
const PAD = 1;
const EPS = 1e-4;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rgb(hex) {
  const value = parseInt(String(hex ?? '#808080').replace('#', ''), 16);
  // sRGB to linear, roughly: the bake works in linear light like the renderer.
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((c) => (c / 255) ** 2.2);
}

const box = (position, size, albedo) => ({
  min: position.map((p, i) => p - size[i] / 2),
  max: position.map((p, i) => p + size[i] / 2),
  albedo,
});

// Furniture as occluders. A model's position is its base; a built box's is
// its centre. A turned piece becomes the box around its footprint.
function occluderFor(item) {
  if (item.kind === 'wallArt' || item.kind === 'lightMarker' || !item.size) return null;
  const [sx, sy, sz] = item.size;
  // Small things and thin trim (rails, frames, papers) change nothing at this
  // resolution and cost a test on every ray.
  if (Math.max(sx, sy, sz) < 0.25 || Math.min(sx, sy, sz) < 0.1) return null;
  const c = Math.abs(Math.cos(item.yaw ?? 0));
  const s = Math.abs(Math.sin(item.yaw ?? 0));
  const size = [c * sx + s * sz, sy, s * sx + c * sz];
  const y = item.model ? item.position[1] + sy / 2 : item.position[1];
  return box([item.position[0], y, item.position[2]], size, rgb(item.color ?? (item.model ? '#5a4632' : '#4a3826')));
}

// Nearest hit along a ray, ignoring any box the origin is inside (a light
// inside its own lamp, a texel under a skirting board).
function trace(boxes, o, d, maxT) {
  let best = maxT;
  let hit = -1;
  for (let i = 0; i < boxes.length; i += 1) {
    const b = boxes[i];
    let t0 = -Infinity;
    let t1 = Infinity;
    for (let k = 0; k < 3; k += 1) {
      if (Math.abs(d[k]) < 1e-9) {
        if (o[k] < b.min[k] || o[k] > b.max[k]) { t0 = Infinity; break; }
        continue;
      }
      const inv = 1 / d[k];
      let a = (b.min[k] - o[k]) * inv;
      let c = (b.max[k] - o[k]) * inv;
      if (a > c) [a, c] = [c, a];
      if (a > t0) t0 = a;
      if (c < t1) t1 = c;
      if (t0 > t1) break;
    }
    if (t0 <= t1 && t0 > EPS && t0 < best) { best = t0; hit = i; }
  }
  return { t: best, hit };
}

// The faces of the shell that face into the room, each a grid of texels.
// Axes: a face with its normal on axis k runs u along (k+1)%3 and v along
// (k+2)%3, measured from the box's min corner. scene/Room.jsx uses the same
// rule to place each vertex in the atlas.
function shellFaces(shell, inside) {
  const faces = [];
  shell.forEach((b, boxIndex) => {
    for (let k = 0; k < 3; k += 1) {
      for (const sign of [-1, 1]) {
        const a = (k + 1) % 3;
        const c = (k + 2) % 3;
        const lenU = b.max[a] - b.min[a];
        const lenV = b.max[c] - b.min[c];
        if (lenU < 0.05 || lenV < 0.05) continue;
        const plane = sign > 0 ? b.max[k] : b.min[k];
        const probe = [0, 0, 0];
        probe[k] = plane + sign * 0.05;
        probe[a] = (b.min[a] + b.max[a]) / 2;
        probe[c] = (b.min[c] + b.max[c]) / 2;
        if (!inside(probe)) continue;
        faces.push({
          boxIndex, k, sign, a, c, plane, min: b.min, lenU, lenV,
          w: Math.max(2, Math.ceil(lenU * TEXELS_PER_METRE)),
          h: Math.max(2, Math.ceil(lenV * TEXELS_PER_METRE)),
        });
      }
    }
  });
  return faces;
}

// Shelf packing into rows of a fixed width. Texel (0,0)–(1,1) is reserved
// for faces that are not baked, which sample a flat average.
function pack(faces) {
  const width = 256;
  let x = 2 + PAD;
  let y = 0;
  let rowH = 2 + PAD * 2;
  for (const face of [...faces].sort((p, q) => q.h - p.h)) {
    const fw = face.w + PAD * 2;
    const fh = face.h + PAD * 2;
    if (x + fw > width) { x = 0; y += rowH; rowH = 0; }
    face.x = x + PAD;
    face.y = y + PAD;
    x += fw;
    rowH = Math.max(rowH, fh);
  }
  return { width, height: y + rowH };
}

function cosineDirection(n, r1, r2) {
  // Orthonormal basis around n, then a cosine-weighted hemisphere sample.
  const t = Math.abs(n[0]) > 0.5 ? [0, 1, 0] : [1, 0, 0];
  const b1 = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  const l = Math.hypot(...b1);
  b1[0] /= l; b1[1] /= l; b1[2] /= l;
  const b2 = [n[1] * b1[2] - n[2] * b1[1], n[2] * b1[0] - n[0] * b1[2], n[0] * b1[1] - n[1] * b1[0]];
  const phi = 2 * Math.PI * r1;
  const r = Math.sqrt(r2);
  const x = r * Math.cos(phi);
  const y = r * Math.sin(phi);
  const z = Math.sqrt(Math.max(0, 1 - r2));
  return [0, 1, 2].map((i) => b1[i] * x + b2[i] * y + n[i] * z);
}

/**
 * input: { shell: [{position, size, albedo}], items, windows: [{position,
 * width, height, normal}], suns: [{direction, intensity}], lights:
 * [{position, intensity}], bounds: {min, max}, skyRadiance }. Colours are hex strings.
 * Returns { width, height, day, gas (Float32Array RGB), faces }.
 */
export function bakeRoom(input) {
  const shell = input.shell.map((b) => box(b.position, b.size, rgb(b.albedo)));
  const occluders = (input.items ?? []).map(occluderFor).filter(Boolean);
  const boxes = [...shell, ...occluders];
  const { min, max } = input.bounds;
  const inShell = (p) => shell.some((b) => p.every((v, i) => v > b.min[i] && v < b.max[i]));
  const inside = (p) => p.every((v, i) => v > min[i] && v < max[i]) && !inShell(p);
  const faces = shellFaces(shell, inside);
  const { width, height } = pack(faces);
  const random = rng(input.seed ?? 7);

  // Every texel: position, normal, albedo, and where in the atlas it lives.
  const texels = [];
  faces.forEach((face, faceIndex) => {
    const n = [0, 0, 0];
    n[face.k] = face.sign;
    face.first = texels.length;
    for (let j = 0; j < face.h; j += 1) {
      for (let i = 0; i < face.w; i += 1) {
        const p = [0, 0, 0];
        p[face.k] = face.plane + face.sign * 0.01;
        p[face.a] = face.min[face.a] + ((i + 0.5) / face.w) * face.lenU;
        p[face.c] = face.min[face.c] + ((j + 0.5) / face.h) * face.lenV;
        texels.push({ p, n, albedo: shell[face.boxIndex].albedo, face: faceIndex, i, j });
      }
    }
  });
  // A ray that lands on a shell box resolves to the nearest texel on the
  // face it struck, so bounce light reads that texel's brightness.
  const facesOf = shell.map((_, boxIndex) => faces.filter((face) => face.boxIndex === boxIndex));
  const landing = (point, boxIndex) => {
    let best = -1;
    let bestDist = Infinity;
    for (const face of facesOf[boxIndex]) {
      const dist = Math.abs(point[face.k] - face.plane);
      if (dist >= bestDist) continue;
      const i = Math.min(face.w - 1, Math.max(0, Math.floor(((point[face.a] - face.min[face.a]) / face.lenU) * face.w)));
      const j = Math.min(face.h - 1, Math.max(0, Math.floor(((point[face.c] - face.min[face.c]) / face.lenV) * face.h)));
      bestDist = dist;
      best = face.first + j * face.w + i;
    }
    return best;
  };

  const count = texels.length;
  const skyDirect = new Float32Array(count);
  const sunDirect = new Float32Array(count);
  const gasDirect = new Float32Array(count);
  for (let index = 0; index < count; index += 1) {
    const { p, n } = texels[index];
    // Skylight through each window, sampled over the opening.
    let sky = 0;
    for (const win of input.windows) {
      const alongX = win.normal[2] !== 0;
      const area = win.width * win.height;
      for (let s = 0; s < SKY_SAMPLES; s += 1) {
        const u = (random() - 0.5) * 0.92 * win.width;
        const v = (random() - 0.5) * 0.92 * win.height;
        const q = [win.position[0] + (alongX ? u : 0), win.position[1] + v, win.position[2] + (alongX ? 0 : u)];
        const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
        const r = Math.hypot(...d);
        const dir = d.map((x) => x / r);
        const cosP = dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2];
        if (cosP <= 0) continue;
        const cosQ = Math.abs(dir[0] * win.normal[0] + dir[1] * win.normal[1] + dir[2] * win.normal[2]);
        if (trace(boxes, p, dir, r * 0.98).hit >= 0) continue;
        sky += (cosP * cosQ * area) / (Math.max(r * r, 0.05) * SKY_SAMPLES);
      }
    }
    // Irradiance from a window of uniform radiance `skyRadiance`, in the same
    // units three.js uses for its lights.
    skyDirect[index] = sky * (input.skyRadiance ?? 1);
    // Sun through any window: the walls are cut around their openings, so a
    // ray that leaves the room without striking anything went out of a window.
    let sun = 0;
    for (const s of input.suns) {
      const cos = s.direction[0] * n[0] + s.direction[1] * n[1] + s.direction[2] * n[2];
      if (cos <= 0) continue;
      if (trace(boxes, p, s.direction, 60).hit < 0) sun += s.intensity * cos;
    }
    sunDirect[index] = sun;
    let gas = 0;
    for (const light of input.lights) {
      const d = [p[0] - light.position[0], p[1] - light.position[1], p[2] - light.position[2]];
      const r = Math.hypot(...d);
      const dir = d.map((x) => x / r);
      const cos = -(dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2]);
      if (cos <= 0) continue;
      if (trace(boxes, light.position, dir, r * 0.98).hit >= 0) continue;
      gas += (light.intensity * cos) / Math.max(r * r, 0.1);
    }
    gasDirect[index] = gas;
  }

  // Where each bounce ray from each texel lands: a texel, an occluder (its
  // index, negated), or nothing. Stored once, then gathered twice.
  const landed = new Int32Array(count * BOUNCE_RAYS);
  for (let index = 0; index < count; index += 1) {
    const { p, n } = texels[index];
    for (let r = 0; r < BOUNCE_RAYS; r += 1) {
      const d = cosineDirection(n, random(), random());
      const { t, hit } = trace(boxes, p, d, 40);
      let code = -1;
      if (hit >= shell.length) code = -2 - (hit - shell.length);
      else if (hit >= 0) code = landing([p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t], hit);
      landed[index * BOUNCE_RAYS + r] = code;
    }
  }

  // Two gathers: light off the lit surfaces, then off what that lit. Values
  // are irradiance; a diffuse surface sends back its albedo times what it
  // receives, so a cosine-weighted gather is just the mean of albedo × E. An
  // occluder returns the room's average, since its own faces are not baked.
  const gather = (direct) => {
    const total = direct.map((v) => v);
    let previous = direct;
    for (let pass = 0; pass < 2; pass += 1) {
      const next = new Float32Array(count * 3);
      const mean = [0, 0, 0];
      for (let i = 0; i < count; i += 1) for (let c = 0; c < 3; c += 1) mean[c] += previous[i * 3 + c] / count;
      for (let i = 0; i < count; i += 1) {
        const sum = [0, 0, 0];
        for (let r = 0; r < BOUNCE_RAYS; r += 1) {
          const code = landed[i * BOUNCE_RAYS + r];
          if (code === -1) continue;
          if (code < -1) {
            const albedo = occluders[-2 - code].albedo;
            for (let c = 0; c < 3; c += 1) sum[c] += albedo[c] * mean[c];
            continue;
          }
          const albedo = texels[code].albedo;
          for (let c = 0; c < 3; c += 1) sum[c] += albedo[c] * previous[code * 3 + c];
        }
        for (let c = 0; c < 3; c += 1) next[i * 3 + c] = sum[c] / BOUNCE_RAYS;
      }
      for (let i = 0; i < count * 3; i += 1) total[i] += next[i];
      previous = next;
    }
    return total;
  };
  const grey = (values) => {
    const out = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = values[i];
    return out;
  };
  // Direct skylight stays in the day layer; direct sun and gas do not, since
  // the live lights already draw them. Only their bounce is baked. `gather`
  // returns direct plus bounce, so the direct sun is taken back out.
  const dayAll = gather(grey(sunDirect.map((v, i) => v + skyDirect[i])));
  const day = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) for (let c = 0; c < 3; c += 1) day[i * 3 + c] = dayAll[i * 3 + c] - sunDirect[i];
  // A texel under a piece that stands on the floor lies inside its box, which
  // the tracer ignores, so it would come out fully lit. Under a desk or a
  // couch it is in fact the darkest place in the room.
  const UNDER = 0.3;
  const under = texels.map(({ p }) => occluders.some((b) => p.every((v, k) => v > b.min[k] && v < b.max[k])));
  const gasAll = gather(grey(gasDirect));
  const gas = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const shade = under[i] ? UNDER : 1;
    for (let c = 0; c < 3; c += 1) {
      gas[i * 3 + c] = (gasAll[i * 3 + c] - gasDirect[i]) * shade;
      day[i * 3 + c] *= shade;
    }
  }

  return {
    width,
    height,
    day: toAtlas(day, texels, faces, width, height),
    gas: toAtlas(gas, texels, faces, width, height),
    faces: faces.map(({ boxIndex, k, sign, x, y, w, h }) => ({ boxIndex, k, sign, x, y, w, h })),
  };
}

// Lays texel values into the atlas, softens the noise with a small blur
// inside each face, and copies each face's edge into its padding so bilinear
// filtering never reaches a neighbour. The reserved corner gets the mean.
function toAtlas(values, texels, faces, width, height) {
  const atlas = new Float32Array(width * height * 3);
  const mean = [0, 0, 0];
  for (let i = 0; i < texels.length; i += 1) for (let c = 0; c < 3; c += 1) mean[c] += values[i * 3 + c] / Math.max(1, texels.length);
  for (const face of faces) {
    const at = (i, j) => face.first + Math.min(face.h - 1, Math.max(0, j)) * face.w + Math.min(face.w - 1, Math.max(0, i));
    for (let j = -PAD; j < face.h + PAD; j += 1) {
      for (let i = -PAD; i < face.w + PAD; i += 1) {
        const out = ((face.y + j) * width + face.x + i) * 3;
        for (let c = 0; c < 3; c += 1) {
          let sum = 0;
          for (let dj = -1; dj <= 1; dj += 1) for (let di = -1; di <= 1; di += 1) sum += values[at(i + di, j + dj) * 3 + c];
          atlas[out + c] = Math.max(0, sum / 9);
        }
      }
    }
  }
  for (let j = 0; j < 2; j += 1) for (let i = 0; i < 2; i += 1) for (let c = 0; c < 3; c += 1) atlas[(j * width + i) * 3 + c] = mean[c];
  return atlas;
}
