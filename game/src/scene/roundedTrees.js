import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// The park's simple trees: a trunk and a few rounded lobes, one outline per
// species. ParkShell draws them. With the 'rounded' and 'clustered' tree
// styles they are the only trees; with 'detailed' they stand in until the
// leaf models load.
//
// spread: crown radius as a fraction of height. trunk: bare trunk, same unit.
// lobes: [x, height, z, width, depth]; x, z and width in crown radii, height
// and depth as fractions of the tree's height.
// Outlines and colours are drawn by eye from the general habit of each kind.
const SHAPES = {
  broadleaf: { spread: .28, trunk: .54, leaf: '#55703a', bark: '#534734',
    lobes: [[0, .73, 0, 1, .26], [.57, .65, -.24, .69, .18], [-.49, .67, .32, .71, .185]] },
  // Vase-shaped: a long trunk opening into a wide, flat-topped crown.
  elm: { spread: .36, trunk: .62, leaf: '#4f6a36', bark: '#4f4638',
    lobes: [[0, .82, 0, .8, .17], [.6, .75, .1, .66, .15], [-.55, .76, -.25, .68, .15], [.05, .73, .62, .6, .14], [-.1, .74, -.6, .58, .14]] },
  // Tiers thinning to a point, the trunk showing between them.
  pine: { spread: .22, trunk: .9, leaf: '#33523d', bark: '#5c4234',
    lobes: [[0, .44, 0, 1, .09], [.08, .6, .05, .8, .09], [-.05, .76, -.04, .55, .09], [0, .91, 0, .28, .09]] },
  cypress: { spread: .17, trunk: .5, leaf: '#6c8a4c', bark: '#6a5140',
    lobes: [[0, .4, 0, 1, .17], [0, .62, 0, .72, .17], [0, .83, 0, .4, .16]] },
  poplar: { spread: .11, trunk: .4, leaf: '#58763a', bark: '#676152',
    lobes: [[0, .45, 0, 1, .22], [0, .7, 0, .85, .22], [0, .88, 0, .5, .12]] },
  cottonwood: { spread: .25, trunk: .5, leaf: '#5f7c3c', bark: '#5d5647',
    lobes: [[0, .64, 0, .95, .27], [.35, .82, .1, .6, .17], [-.42, .52, -.15, .62, .16]] },
  // A low dome with long lobes hanging round its edge.
  willow: { spread: .44, trunk: .5, leaf: '#7f9145', bark: '#4a4234',
    lobes: [[0, .7, 0, .72, .2], [.6, .5, .1, .4, .31], [-.52, .5, -.3, .4, .31], [.1, .5, .62, .38, .31], [-.15, .5, -.62, .38, .31]] },
  // Honey locust and its like: thin, open, flat layers.
  compound: { spread: .32, trunk: .6, leaf: '#728a42', bark: '#4c4338',
    lobes: [[0, .8, 0, .78, .12], [.6, .69, .2, .58, .1], [-.6, .71, -.1, .6, .1], [.1, .62, -.6, .5, .09]] },
  beech: { spread: .32, trunk: .34, leaf: '#5c333a', bark: '#77746a',
    lobes: [[0, .6, 0, 1, .3], [.4, .76, .2, .6, .18], [-.42, .46, -.2, .7, .2]] },
  ailanthus: { spread: .34, trunk: .6, leaf: '#64823e', bark: '#5f5a4c',
    lobes: [[0, .8, 0, .9, .14], [.5, .7, .3, .6, .12], [-.5, .72, -.3, .6, .12]] },
};
SHAPES['old-elm'] = { ...SHAPES.elm, spread: .4 };

// Several park trees share one outline; the leaf colour tells them apart.
const LEAF_BY_NAME = {
  'silver maple': '#75886a',
  'red maple': '#4d6b36',
  catalpa: '#6b8b40',
  buckeye: '#405c33',
  alder: '#4a6436',
  'Osage orange': '#5b7d33',
  'Japanese pagoda tree': '#5c7a45',
  'white pine': '#3c5c4b',
  'Austrian pine': '#2b4636',
  'Scotch pine': '#47614a',
};

function hash01(seed) {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

const paint = new THREE.Color();

// Clustered broadleaf crowns follow the forks. Conifers and poplars keep
// the narrow, stacked outline of the species.
const STACKED = new Set(['pine', 'cypress', 'poplar']);
const FLAT_TOPPED = new Set(['elm', 'old-elm', 'compound', 'ailanthus']);

function clusteredTree(item, shape) {
  const [x, y, z] = item.position;
  const base = y - item.size[1] / 2;
  // Tall trees are brought down toward the rest; the tallest stay tallest.
  const height = item.tree.height > 10 ? 10 + (item.tree.height - 10) * .4 : item.tree.height;
  // The trunk thins with the lost height. Its collider keeps the old width.
  const girth = item.size[0] * Math.max(.6, height / item.tree.height);
  const seed = x * 3.7 + z * 1.3;
  const turn = hash01(seed) * Math.PI * 2;
  paint.set(LEAF_BY_NAME[item.tree.name] ?? shape.leaf).offsetHSL((hash01(seed + 2) - .5) * .03, 0, (hash01(seed + 1) - .5) * .06);
  const leaf = paint.clone();
  const shade = (lift) => { paint.copy(leaf).offsetHSL(0, 0, lift); return [paint.r, paint.g, paint.b]; };
  paint.set(shape.bark);
  const bark = [paint.r, paint.g, paint.b];
  const species = item.tree.species;
  if (STACKED.has(species)) {
    const radius = Math.min(height * shape.spread, 6);
    return {
      trunk: { p: [x, base + height * shape.trunk / 2, z], s: [girth, height * shape.trunk, girth], color: bark },
      crowns: shape.lobes.map(([, oy, , width, depth], index) => ({
        p: [x, base + oy * height, z], s: [radius * width, height * depth * 1.25, radius * width],
        color: shade(index * .012), r: [0, turn + index, 0],
      })),
    };
  }
  const trunkTop = height * Math.min(shape.trunk * .62, .36);
  const radius = Math.min(height * shape.spread * 1.08, 5.5);
  const spreading = FLAT_TOPPED.has(species);
  const flat = spreading ? .76 : 1;
  const tall = (height - trunkTop) * .5 * flat;
  const centre = base + trunkTop + tall * .92;
  const ball = (angle, out, up, size, squash, lift) => ({
    p: [x + Math.cos(angle) * out * radius, centre + up * tall, z + Math.sin(angle) * out * radius],
    s: [radius * size, Math.min(radius * size * squash, tall * 1.05), radius * size],
    color: shade(lift), r: [0, angle * 2.3, 0],
  });
  const crowns = [ball(0, 0, spreading ? .25 : 0, .78, spreading ? .68 : .95, 0), ball(turn, .18, .52, .56, .84, .02)];
  const branches = [];
  const upAxis = new THREE.Vector3(0, 1, 0);
  const limb = (a, b, width) => {
    const direction = new THREE.Vector3().subVectors(b, a);
    const length = direction.length();
    branches.push({
      p: a.clone().lerp(b, .5).toArray(), s: [width, length, width], color: bark,
      q: new THREE.Quaternion().setFromUnitVectors(upAxis, direction.normalize()).toArray(),
    });
  };
  const count = species === 'willow' ? 6 : 5;
  for (let index = 0; index < count; index += 1) {
    const angle = turn + index / count * Math.PI * 2 + (hash01(seed + index * 3.3) - .5) * .5;
    const up = species === 'willow' ? -.35 : (hash01(seed + index * 7.1) - .55) * .7;
    const reach = (spreading ? .78 : .59) + hash01(seed + index * 1.9) * .18;
    const outer = ball(angle, reach, up, .46 + hash01(seed + index * 5.1) * .14,
      species === 'willow' ? 1.5 : spreading ? .70 : .9, up * .03);
    crowns.push(outer);
    const fork = new THREE.Vector3(x, base + trunkTop * (.72 + .28 * hash01(seed + index)), z);
    const tip = new THREE.Vector3(...outer.p);
    const elbow = fork.clone().lerp(tip, .46);
    elbow.y += height * .065;
    limb(fork, elbow, girth * .51);
    limb(elbow, tip, girth * .32);
  }
  // The trunk runs up into the crown, so no gap shows from below.
  const trunkHeight = trunkTop + tall * .5;
  return { trunk: { p: [x, base + trunkHeight / 2, z], s: [girth, trunkHeight, girth], color: bark }, branches, crowns };
}

// Instance entries (see lib/instances.js) for one tree item.
export function roundedTree(item, clustered = false) {
  if (clustered) return clusteredTree(item, SHAPES[item.tree.species] ?? SHAPES.broadleaf);
  const shape = SHAPES[item.tree.species] ?? SHAPES.broadleaf;
  const [x, y, z] = item.position;
  const height = item.tree.height;
  const base = y - item.size[1] / 2;
  const radius = Math.min(height * shape.spread, 6);
  const seed = x * 3.7 + z * 1.3;
  const turn = hash01(seed) * Math.PI * 2;
  const cos = Math.cos(turn), sin = Math.sin(turn);
  paint.set(LEAF_BY_NAME[item.tree.name] ?? shape.leaf).offsetHSL((hash01(seed + 2) - .5) * .025, 0, (hash01(seed + 1) - .5) * .06);
  const color = [paint.r, paint.g, paint.b];
  paint.set(shape.bark);
  const trunk = {
    p: [x, base + height * shape.trunk / 2, z], s: [item.size[0], height * shape.trunk, item.size[0]],
    color: [paint.r, paint.g, paint.b],
  };
  const crowns = shape.lobes.map(([ox, oy, oz, width, depth], index) => {
    const size = .92 + hash01(seed + index * 5.1) * .16;
    return {
      p: [x + (ox * cos - oz * sin) * radius, base + oy * height, z + (ox * sin + oz * cos) * radius],
      s: [radius * width * size, height * depth * size, radius * width * size], color, r: [0, turn + index, 0],
    };
  });
  return { trunk, crowns };
}

// The flared foot and the shallower bend above it also work at a branch joint.
// The ends meet the ground, another limb, or a crown and can stay open.
export function clusteredTrunkGeometry() {
  const geometry = new THREE.CylinderGeometry(.34, .55, 1, 7, 2, true);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i), y = position.getY(i);
    if (y < 0) {
      const flare = 1.28 + .21 * Math.cos(3 * Math.atan2(x, z));
      position.setXYZ(i, x * flare, y, z * flare);
    } else if (y === 0) {
      position.setXYZ(i, x * .94 + .045, -.32, z * .94);
    }
  }
  geometry.computeVertexNormals();
  // Share the normal across the cylinder's split texture seam.
  const normal = geometry.attributes.normal;
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let start = 0; start < position.count; start += 8) {
    a.fromBufferAttribute(normal, start).add(b.fromBufferAttribute(normal, start + 7)).normalize();
    normal.setXYZ(start, a.x, a.y, a.z);
    normal.setXYZ(start + 7, a.x, a.y, a.z);
  }
  return geometry;
}

export function clusteredBarkMaterial() {
  const material = new THREE.MeshStandardMaterial({ roughness: 1 });
  if (typeof document !== 'undefined') {
    const texture = new THREE.TextureLoader().load('/textures/park-start/trunk-furrows.webp');
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    material.map = texture;
  }
  return material;
}

// Each lobe only turns about the vertical, so its own normal gives the
// underside shade. Clustered crowns also carry cutout leaves.
export function crownMaterial(soft = false) {
  const material = new THREE.MeshStandardMaterial({ roughness: 1 });
  if (soft) {
    // Only the upper-left atlas cell contains the solid crown. Hide the
    // other three cells until their leaf artwork arrives.
    const placeholder = new THREE.DataTexture(new Uint8Array([
      255, 255, 255, 0,   255, 255, 255, 0,
      255, 255, 255, 255, 255, 255, 255, 0,
    ]), 2, 2);
    placeholder.needsUpdate = true;
    material.map = placeholder;
    material.alphaTest = .4;
  }
  const wash = { value: null }, ready = { value: false };
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying float vCrownUp;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n  vCrownUp = normal.y;');
    shader.fragmentShader = 'varying float vCrownUp;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= mix(' + (soft ? '0.7, 1.1' : '0.55, 1.12') + ', smoothstep(-0.7, 0.6, vCrownUp));');
    if (!soft) return;
    if (!wash.value) {
      new THREE.TextureLoader().load('/textures/park-start/canopy-sprays.webp', (atlas) => {
        material.map.dispose();
        atlas.colorSpace = THREE.SRGBColorSpace;
        material.map = atlas;
      });
      wash.value = new THREE.TextureLoader().load('/textures/park-start/canopy-wash.webp', () => { ready.value = true; });
      wash.value.wrapS = wash.value.wrapT = THREE.RepeatWrapping;
    }
    shader.uniforms.canopyWash = wash;
    shader.uniforms.canopyWashReady = ready;
    shader.vertexShader = 'varying vec3 vLeafPosition, vLeafWeight;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', `#include <begin_vertex>
      vec3 leafPoint = position;
      #ifdef USE_INSTANCING
        leafPoint *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        leafPoint += instanceMatrix[3].xyz;
      #endif
      vLeafWeight = abs(normal);
      vLeafPosition = leafPoint * .29;`);
    shader.fragmentShader = 'uniform sampler2D canopyWash; uniform bool canopyWashReady; varying vec3 vLeafPosition, vLeafWeight;\n' + shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>', `#ifdef HOPPER_SHADING
      if (illustration.x > .5 && canopyWashReady) {
        vec3 w = vLeafWeight * vLeafWeight;
        w /= max(.001, w.x + w.y + w.z);
        float mark = dot(w, vec3(texture2D(canopyWash, vLeafPosition.zy).r,
          texture2D(canopyWash, vLeafPosition.xz).r, texture2D(canopyWash, vLeafPosition.xy).r));
        float light = smoothstep(.24, .76, mark);
        diffuseColor.rgb *= mix(vec3(.69, .83, .99), vec3(1.66, 1.53, 1.25), light);
      }
      #endif
      #include <roughnessmap_fragment>`);
  };
  material.customProgramCacheKey = () => 'rounded-crown-v2-' + soft;
  return material;
}

// A ball with a few broad swellings, so a crown is not a perfect sphere and
// each lobe looks different once it is turned.
export function crownGeometry(detail = 2, amount = .22, sprays = false) {
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const position = geometry.attributes.position;
  const point = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    point.fromBufferAttribute(position, i).normalize();
    const swell = Math.sin(point.x * 3.1 + 1.3) * Math.sin(point.y * 2.7 + .4) * Math.sin(point.z * 3.4 + 2.1);
    const scallop = sprays ? .085 * Math.sin(8 * point.x + 2 * point.y) * Math.cos(7 * point.z - point.x) : 0;
    point.multiplyScalar(1 + swell * amount + scallop);
    position.setXYZ(i, point.x, point.y, point.z);
  }
  // Icosahedron triangles do not share vertices, so join them first or each
  // face would get its own normal and the crown would look cut from facets.
  const joined = mergeVertices(geometry.deleteAttribute('normal').deleteAttribute('uv'));
  joined.computeVertexNormals();
  return sprays ? addLeafSprays(joined) : joined;
}

function addLeafSprays(joined) {
  const coreUV = new THREE.BufferAttribute(new Float32Array(joined.attributes.position.count * 2), 2);
  for (let i = 0; i < coreUV.count; i++) coreUV.setXY(i, .25, .75);
  joined.setAttribute('uv', coreUV);

  const positions = [], normals = [], uvs = [], indices = [];
  const samples = joined.attributes.position, normal = new THREE.Vector3();
  // Sample the modeled surface so the base of every spray is buried in leaves.
  const face = joined.index;
  const origins = Array.from({ length: samples.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(samples, i));
  const points = origins.slice();
  for (let i = 0; i < face.count; i += 3) {
    if (i % 9 === 0) continue;
    points.push(origins[face.getX(i)].clone().add(origins[face.getX(i + 1)]).add(origins[face.getX(i + 2)]).multiplyScalar(1 / 3));
  }
  for (const [i, origin] of points.entries()) {
    normal.copy(origin).normalize();
    const side = new THREE.Vector3().crossVectors(normal, new THREE.Vector3(0, 1, 0));
    if (side.lengthSq() < .001) side.set(1, 0, 0);
    side.normalize().applyAxisAngle(normal, hash01(i) * Math.PI * 2);
    const tip = new THREE.Vector3().crossVectors(normal, side).multiplyScalar(.46).addScaledVector(normal, .23);
    origin.addScaledVector(normal, -.092);
    side.multiplyScalar(.27 + .09 * hash01(i + .3));
    const base = positions.length / 3;
    const cell = 1 + Math.floor(hash01(i + .8) * 3);
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      positions.push(...origin.clone().addScaledVector(side, 2 * u - 1).addScaledVector(tip, v).toArray());
      normals.push(normal.x, normal.y, normal.z);
      uvs.push((cell % 2 + .012 + u * .976) * .5, (1 - Math.floor(cell / 2) + .012 + v * .976) * .5);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const fringe = new THREE.BufferGeometry();
  fringe.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  fringe.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  fringe.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  fringe.setIndex(indices);
  return mergeGeometries([joined, fringe]);
}
