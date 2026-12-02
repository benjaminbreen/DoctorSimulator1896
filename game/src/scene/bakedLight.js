import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { solarRamps } from '../world/solar.js';
import { degToRad } from '../movement/mathUtils.js';
import { gameDebug } from '../debug.js';

// Baked bounce light for a room's shell (see world/lightBake.js). The bake
// runs once per room in a worker; until it arrives the room renders as it
// always has. The two baked layers are mixed into one lightmap whenever the
// daylight or the lamp settings change noticeably.

let worker = null;
let nextId = 0;
const pending = new Map();
const bakes = new Map();

function bake(key, input) {
  if (bakes.has(key)) return bakes.get(key);
  worker ??= new Worker(new URL('./lightBakeWorker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data: { id, result } }) => {
    pending.get(id)?.(result);
    pending.delete(id);
  };
  const id = nextId += 1;
  const promise = new Promise((resolve) => pending.set(id, resolve));
  worker.postMessage({ id, input });
  bakes.set(key, promise);
  return promise;
}

// Same as LightingRig's sunOffset: the hole normal turned by azimuth and
// tilted up by elevation.
function sunDirection(normal, elevationDeg, azimuthDeg) {
  const azimuth = degToRad(azimuthDeg);
  const elevation = degToRad(elevationDeg);
  const hx = normal[0] * Math.cos(azimuth) + normal[2] * Math.sin(azimuth);
  const hz = -normal[0] * Math.sin(azimuth) + normal[2] * Math.cos(azimuth);
  return [hx * Math.cos(elevation), Math.sin(elevation), hz * Math.cos(elevation)];
}

export function shellBoxes(room) {
  return [room.floor, room.ceiling, ...(room.floorPatches ?? []), ...(room.ceilingPatches ?? []), ...room.wallBoxes]
    .filter(Boolean);
}

function bakeInput(room, lighting, values) {
  const colors = lighting.materials;
  const shell = shellBoxes(room);
  const albedo = (b) => (b === room.floor || room.floorPatches?.includes(b) ? colors.floor
    : b === room.ceiling || room.ceilingPatches?.includes(b) ? colors.ceiling : colors.wall);
  const floors = [room.floor, ...(room.floorPatches ?? [])];
  const top = (room.ceiling?.position[1] ?? 4) - 0.05;
  return {
    shell: shell.map((b) => ({ position: b.position, size: b.size, albedo: albedo(b) })),
    items: room.furnitureBoxes.map(({ kind, model, position, size, yaw, color }) => ({ kind, model, position, size, yaw, color })),
    windows: room.windowHoles.map(({ position, width, height, normal }) => ({ position, width, height, normal })),
    suns: lighting.windowPortals.flatMap((portal) => {
      const hole = room.windowHoles.find((h) => h.id === portal.windowId);
      return hole ? [{ direction: sunDirection(hole.normal, values.windowElevationDeg, portal.azimuthDeg), intensity: portal.intensity }] : [];
    }),
    lights: lighting.gaslights.flatMap((light) => {
      const marker = room.lightMarkers.find((m) => m.id === light.propId);
      return marker ? [{ position: marker.position, intensity: light.intensity }] : [];
    }),
    // Window radiance, set by eye against the live lights: an overcast-bright
    // city sky seen through dirty glass.
    skyRadiance: 4,
    bounds: {
      min: [Math.min(...floors.map((f) => f.position[0] - f.size[0] / 2)), 0, Math.min(...floors.map((f) => f.position[2] - f.size[2] / 2))],
      max: [Math.max(...floors.map((f) => f.position[0] + f.size[0] / 2)), top, Math.max(...floors.map((f) => f.position[2] + f.size[2] / 2))],
    },
  };
}

// Atlas coordinates on a second UV channel. Each BoxGeometry face is four
// vertices in the order +x, -x, +y, -y, +z, -z; a face runs u along axis
// (k+1)%3 and v along (k+2)%3 from the box's min corner, as the bake does.
function atlasGeometry(box, faces, width, height) {
  const geometry = new THREE.BoxGeometry(...box.size);
  const position = geometry.attributes.position;
  const uv1 = new Float32Array(position.count * 2);
  for (let v = 0; v < position.count; v += 1) {
    const group = Math.floor(v / 4);
    const k = Math.floor(group / 2);
    const sign = group % 2 === 0 ? 1 : -1;
    const face = faces.find((f) => f.k === k && f.sign === sign);
    if (!face) {
      uv1[v * 2] = 1 / width;
      uv1[v * 2 + 1] = 1 / height;
      continue;
    }
    const a = (k + 1) % 3;
    const c = (k + 2) % 3;
    const p = [position.getX(v), position.getY(v), position.getZ(v)];
    const u = p[a] / box.size[a] + 0.5;
    const w = p[c] / box.size[c] + 0.5;
    uv1[v * 2] = (face.x + u * face.w) / width;
    uv1[v * 2 + 1] = (face.y + w * face.h) / height;
  }
  geometry.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  return geometry;
}

export function useBakedLight(room, lighting, runtime) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (room.exterior || runtime.values.bakedLight === 0) return undefined;
    let live = true;
    const key = `${lighting.id}:${room.floor.size.join('x')}:${room.furnitureBoxes.length}:${runtime.values.windowElevationDeg}`;
    bake(key, bakeInput(room, lighting, runtime.values)).then((value) => { if (live) setResult(value); });
    return () => { live = false; setResult(null); };
    // The elevation is read once per room: it is a tuning slider, not the hour.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, lighting]);

  const baked = useMemo(() => {
    if (!result) return null;
    const { width, height } = result;
    const texture = new THREE.DataTexture(new Uint16Array(width * height * 4), width, height, THREE.RGBAFormat, THREE.HalfFloatType);
    texture.channel = 1;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.colorSpace = THREE.LinearSRGBColorSpace;
    const geometries = new Map();
    shellBoxes(room).forEach((box, index) => {
      geometries.set(box.id, atlasGeometry(box, result.faces.filter((f) => f.boxIndex === index), width, height));
    });
    return { texture, geometries, result, mixed: null };
  }, [result, room]);

  // LightingRig reads this: a baked room needs less of the flat fill, which
  // is what the bake replaces.
  useEffect(() => {
    gameDebug.bakedRoom = Boolean(baked);
    return () => { gameDebug.bakedRoom = false; };
  }, [baked]);

  useEffect(() => () => {
    baked?.texture.dispose();
    baked?.geometries.forEach((geometry) => geometry.dispose());
  }, [baked]);

  const day = useMemo(() => new THREE.Color(), []);
  const gas = useMemo(() => new THREE.Color(), []);
  const neutral = useMemo(() => new THREE.Color('#f4ece0'), []);
  useFrame(() => {
    if (!baked) return;
    const values = runtime.values;
    const { daylight } = solarRamps(values.timeOfDay, values.dayOfYear);
    const strength = values.bakedLight ?? 1;
    // Mostly neutral: the blue of the window colour is sky seen directly,
    // while most baked light has come off the floor and walls.
    day.set(values.windowColor).lerp(neutral, 0.65).multiplyScalar(daylight * values.windowIntensity * strength);
    gas.set(values.gaslightColor).multiplyScalar(values.gaslightIntensity * strength);
    const key = [day.r, day.g, day.b, gas.r, gas.g, gas.b].map((v) => v.toFixed(3)).join();
    if (key === baked.mixed) return;
    baked.mixed = key;
    const { day: dayLayer, gas: gasLayer } = baked.result;
    const out = baked.texture.image.data;
    for (let i = 0, j = 0; i < dayLayer.length; i += 3, j += 4) {
      out[j] = THREE.DataUtils.toHalfFloat(dayLayer[i] * day.r + gasLayer[i] * gas.r);
      out[j + 1] = THREE.DataUtils.toHalfFloat(dayLayer[i + 1] * day.g + gasLayer[i + 1] * gas.g);
      out[j + 2] = THREE.DataUtils.toHalfFloat(dayLayer[i + 2] * day.b + gasLayer[i + 2] * gas.b);
      out[j + 3] = 15360;
    }
    baked.texture.needsUpdate = true;
  });
  return baked;
}
