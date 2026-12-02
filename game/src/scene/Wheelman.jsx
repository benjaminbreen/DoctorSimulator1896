import { useCallback, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { GLTFLoader } from './modelLoader.js';
import { getKTX2Loader } from './ktx2.js';
import { normalizeNonmetallicCharacterMaterial } from './characterMaterials.js';
import { buildSafetyBicycle } from './safetyBicycle.js';
import { createWheelman, reach } from './wheelman.js';
import { findMixamoBone } from './walkingStick.js';
import { gameDebug } from '../debug.js';
import { playSfx } from '../audio/sound.js';
import { PARK_GARDENER_MODEL_FILE } from '../world/parkGardener.js';
import { PEDESTRIAN_ARCHETYPES, PEDESTRIAN_REACTION_FILE } from '../world/pedestrianCatalog.js';
import { figureHeight } from '../world/figureHeights.js';
import { terrainHeight } from '../world/terrain.js';
import { clearScorcher, pathPoint, scorcher } from '../world/wheelman.js';

// The Scorcher event in the park: the wheelman, the woman he knocks, and her
// parcels. world/wheelman.js decides where and when; this draws it. Both
// figures reuse models the park has already loaded. Hidden between events.

const RIDER_HEIGHT = 1.7;
const WOMAN_HEIGHT = figureHeight('working-woman');
// Half the distance between the wheel contact points; as safetyBicycle.js.
const HALF_WHEELBASE = 0.53;
const WALK_SPEED = 1.15;
// Seconds per parcel picked up, with the doctor's help and without it.
const GATHER_PACE = { helped: 0.45, alone: 3.5 };
const GATHER_DELAY = { helped: 0.5, alone: 5 };
const GONE_BEYOND = 38;
// Width, height, depth of each parcel, largest first: the order they stack.
const PARCELS = [
  [0.34, 0.12, 0.26], [0.3, 0.11, 0.23], [0.25, 0.1, 0.2], [0.2, 0.09, 0.17], [0.16, 0.08, 0.13],
];
const STACK_BASE = 0.5 * WOMAN_HEIGHT;
const STACK_FORWARD = 0.27;

const turnTo = (from, to, amount) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * amount;

function dress(figure, height) {
  figure.scale.setScalar(height);
  figure.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    // Posed by hand, outside the bounds the mesh was exported with.
    node.frustumCulled = false;
    node.material = node.material.clone();
    normalizeNonmetallicCharacterMaterial(node.material);
  });
}

function buildParcels() {
  const paper = new THREE.MeshStandardMaterial({ color: '#b28d5c', roughness: 0.9 });
  const string = new THREE.MeshStandardMaterial({ color: '#e8dfc8', roughness: 0.9 });
  const group = new THREE.Group();
  const parcels = PARCELS.map(([width, height, depth]) => {
    const parcel = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), paper);
    const around = new THREE.Mesh(new THREE.BoxGeometry(width + 0.006, height + 0.006, 0.012), string);
    const across = new THREE.Mesh(new THREE.BoxGeometry(0.012, height + 0.006, depth + 0.006), string);
    for (const mesh of [box, around, across]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parcel.add(mesh);
    }
    group.add(parcel);
    return {
      object: parcel, height, held: true, resting: false, lift: 1,
      velocity: new THREE.Vector3(), spin: new THREE.Vector3(), from: new THREE.Vector3(),
    };
  });
  return { group, parcels, materials: [paper, string] };
}

export default function Wheelman() {
  const gl = useThree((state) => state.gl);
  const withLoaders = useCallback((loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.setKTX2Loader(getKTX2Loader(gl));
  }, [gl]);
  const [riderGltf, womanGltf, walkGltf, reactGltf] = useLoader(GLTFLoader, [
    PARK_GARDENER_MODEL_FILE,
    PEDESTRIAN_ARCHETYPES.w.modelPath,
    '/models/pedc-anim-walk.glb',
    PEDESTRIAN_REACTION_FILE,
  ], withLoaders);

  const actor = useMemo(() => {
    const bike = buildSafetyBicycle();
    const riderFigure = cloneSkeleton(riderGltf.scene);
    dress(riderFigure, RIDER_HEIGHT);
    bike.group.add(riderFigure);
    bike.group.rotation.order = 'YXZ';
    const standing = riderGltf.animations.find((clip) => clip.name === 'GardenerIdle') ?? riderGltf.animations[0];

    const woman = new THREE.Group();
    const womanFigure = cloneSkeleton(womanGltf.scene);
    dress(womanFigure, WOMAN_HEIGHT);
    woman.add(womanFigure);
    const mixer = new THREE.AnimationMixer(womanFigure);
    const clip = (gltf) => mixer.clipAction(gltf.animations[0]);
    const actions = { idle: clip(womanGltf), walk: clip(walkGltf), react: clip(reactGltf) };
    actions.react.setLoop(THREE.LoopOnce, 1);
    actions.react.clampWhenFinished = true;
    const arms = ['Left', 'Right'].map((side) => ({
      sign: side === 'Left' ? 1 : -1,
      bones: ['Arm', 'ForeArm', 'Hand'].map((part) => findMixamoBone(womanFigure, `${side}${part}`)),
    }));
    const parcels = buildParcels();

    const root = new THREE.Group();
    root.add(bike.group, woman, parcels.group);
    root.visible = false;
    return {
      root, bike, riderFigure, rider: createWheelman(riderFigure, bike, standing),
      woman, womanFigure, mixer, actions, action: null, arms, ...parcels,
      yaw: 0, victim: null, phase: 'carrying', clock: 0, carry: 1, belled: false, turn: null,
    };
  }, [riderGltf, womanGltf, walkGltf, reactGltf]);

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.1);
    const { ride, victim } = scorcher;
    actor.root.visible = Boolean(ride || victim);
    actor.bike.group.visible = Boolean(ride);
    actor.woman.visible = Boolean(victim);
    actor.group.visible = Boolean(victim);
    const player = gameDebug.player.position;

    if (ride) {
      const { bike } = actor;
      const fresh = ride.travelled === 0;
      ride.travelled += ride.speed * delta;
      if (ride.travelled >= ride.length) {
        scorcher.ride = null;
      } else {
        const at = pathPoint(ride.points, ride.from + ride.direction * ride.travelled, ride.offset);
        const ux = at.ux * ride.direction;
        const uz = at.uz * ride.direction;
        const heading = Math.atan2(ux, uz);
        const before = actor.yaw;
        actor.yaw = fresh ? heading : turnTo(actor.yaw, heading, Math.min(1, delta * 5));
        const front = terrainHeight(at.x + ux * HALF_WHEELBASE, at.z + uz * HALF_WHEELBASE);
        const rear = terrainHeight(at.x - ux * HALF_WHEELBASE, at.z - uz * HALF_WHEELBASE);
        bike.update(ride.travelled, ride.speed);
        bike.group.position.set(at.x, (front + rear) / 2, at.z);
        // He rocks the machine with each pedal stroke and leans into a bend.
        const bend = fresh ? 0 : Math.atan2(Math.sin(actor.yaw - before), Math.cos(actor.yaw - before)) / delta;
        bike.group.rotation.set(
          -Math.atan2(front - rear, HALF_WHEELBASE * 2),
          actor.yaw,
          Math.sin(bike.crankAngle) * 0.045 - THREE.MathUtils.clamp(bend * 0.5, -0.3, 0.3),
        );
        actor.rider.update();
        // The bell, a second and a half before he reaches her.
        if (victim && !actor.belled && ride.travelled > victim.struckAfter - ride.speed * 1.5) {
          actor.belled = true;
          playSfx('bicycle-bell');
        }
      }
    }

    if (!victim) {
      actor.victim = null;
      return;
    }
    if (actor.victim !== victim) {
      // A new staging: parcels back in her arms, standing on the walk.
      actor.victim = victim;
      actor.phase = 'carrying';
      actor.clock = 0;
      actor.carry = 1;
      actor.belled = false;
      actor.turn = null;
      actor.gathered = 0;
      for (const parcel of actor.parcels) Object.assign(parcel, { held: true, resting: false, lift: 1 });
      const at = pathPoint(victim.points, victim.at, victim.offset);
      actor.woman.rotation.y = Math.atan2(at.ux * victim.direction, at.uz * victim.direction);
      play(actor, 'idle', 0.01);
    }
    actor.clock += delta;

    if (actor.phase === 'carrying' && scorcher.ride && scorcher.ride.travelled >= victim.struckAfter) {
      actor.phase = 'struck';
      actor.clock = 0;
      actor.spinFrom = actor.woman.rotation.y;
      play(actor, 'react', 0.1);
      playSfx('parcels-fall');
      scatter(actor, victim, scorcher.ride);
    }
    if (actor.phase === 'struck') {
      // She is spun half around after him.
      const spun = THREE.MathUtils.smoothstep(actor.clock, 0, 0.7);
      actor.woman.rotation.y = actor.spinFrom + spun * 2.5;
      if (actor.clock > 2.2) {
        actor.phase = 'scattered';
        actor.clock = 0;
        play(actor, 'idle', 0.4);
      }
    }
    if (actor.phase === 'scattered' && victim.gather) {
      const due = Math.floor((actor.clock - GATHER_DELAY[victim.gather]) / GATHER_PACE[victim.gather]) + 1;
      while (actor.gathered < Math.min(due, actor.parcels.length)) {
        // Largest first, so the stack builds from the bottom.
        const parcel = actor.parcels[actor.gathered];
        parcel.held = true;
        parcel.lift = 0;
        parcel.from.copy(parcel.object.position);
        actor.gathered += 1;
      }
      if (actor.parcels.every((parcel) => parcel.held && parcel.lift >= 1)) {
        actor.phase = 'gathered';
        actor.clock = 0;
      }
    }
    if (actor.phase === 'gathered' && actor.clock > 2.5) {
      actor.phase = 'leaving';
      play(actor, 'walk', 0.4);
    }

    let at = pathPoint(victim.points, victim.at, victim.offset);
    if (actor.phase === 'leaving') {
      const total = pathPoint(victim.points, Infinity).total;
      victim.at = THREE.MathUtils.clamp(victim.at + victim.direction * WALK_SPEED * delta, 0, total);
      at = pathPoint(victim.points, victim.at, victim.offset);
      const heading = Math.atan2(at.ux * victim.direction, at.uz * victim.direction);
      actor.woman.rotation.y = turnTo(actor.woman.rotation.y, heading, Math.min(1, delta * 3));
      if (victim.at <= 0 || victim.at >= total) play(actor, 'idle', 0.4);
    }
    actor.woman.position.set(at.x, terrainHeight(at.x, at.z), at.z);
    actor.mixer.update(delta);
    actor.woman.updateWorldMatrix(true, true);

    // Arms: under the stack while she holds anything, else as the clip has them.
    const holding = actor.parcels.some((parcel) => parcel.held);
    actor.carry = THREE.MathUtils.clamp(actor.carry + (holding ? 1 : -1) * delta * 3, 0, 1);
    if (actor.carry > 0) {
      const forward = new THREE.Vector3(0, 0, 1).transformDirection(actor.woman.matrixWorld);
      const out = new THREE.Vector3(1, 0, 0).transformDirection(actor.woman.matrixWorld);
      for (const arm of actor.arms) {
        const loose = arm.bones.map((bone) => bone.quaternion.clone());
        const hand = actor.woman.localToWorld(new THREE.Vector3(arm.sign * 0.13, STACK_BASE - 0.02, STACK_FORWARD));
        reach(...arm.bones, hand, out.clone().multiplyScalar(arm.sign).addScaledVector(forward, -0.6).setY(-0.8));
        arm.bones.forEach((bone, index) => bone.quaternion.slerp(loose[index], 1 - actor.carry));
      }
    }

    let stack = STACK_BASE;
    for (const parcel of actor.parcels) {
      if (parcel.held) {
        const slot = actor.woman.localToWorld(new THREE.Vector3(0, stack + parcel.height / 2, STACK_FORWARD));
        stack += parcel.height;
        parcel.lift = Math.min(1, parcel.lift + delta * 3);
        if (parcel.lift < 1) parcel.object.position.lerpVectors(parcel.from, slot, THREE.MathUtils.smoothstep(parcel.lift, 0, 1));
        else parcel.object.position.copy(slot);
        parcel.object.rotation.set(0, turnTo(parcel.object.rotation.y, actor.woman.rotation.y, parcel.lift), 0);
      } else if (!parcel.resting) {
        tumble(parcel, delta);
      }
    }

    // The doctor turns to her when he goes to help. She is put right of
    // centre so the outcome card does not cover her.
    if (victim.gather === 'helped' && !actor.turn && gameDebug.look) {
      actor.turn = { left: 0.9, yaw: Math.atan2(player[0] - at.x, player[2] - at.z) + 0.5 };
    }
    if (actor.turn?.left > 0 && gameDebug.setLook) {
      const amount = Math.min(1, delta / actor.turn.left);
      actor.turn.left -= delta;
      gameDebug.setLook(
        turnTo(gameDebug.look.yaw, actor.turn.yaw, amount),
        gameDebug.look.pitch + (0.16 - gameDebug.look.pitch) * amount,
      );
    }

    const away = Math.hypot(player[0] - at.x, player[2] - at.z);
    if (!scorcher.ride && (away > GONE_BEYOND * 1.6 || (actor.phase === 'leaving' && away > GONE_BEYOND))) clearScorcher();
  });

  useEffect(() => () => {
    actor.mixer.stopAllAction();
    actor.bike.dispose();
    actor.group.traverse((node) => node.geometry?.dispose());
    for (const material of actor.materials) material.dispose();
    for (const figure of [actor.riderFigure, actor.womanFigure]) figure.traverse((node) => node.material?.dispose?.());
  }, [actor]);

  return <primitive object={actor.root} />;
}

function play(actor, name, blend) {
  const next = actor.actions[name];
  if (actor.action === next) return;
  actor.action?.fadeOut(blend);
  next.reset().setEffectiveWeight(1).fadeIn(blend).play();
  actor.action = next;
}

// Throws the parcels out of her arms, roughly the way he is going.
function scatter(actor, victim, ride) {
  let state = (Math.trunc(victim.seed) || 1) >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
  const at = pathPoint(ride.points, victim.at, 0);
  for (const parcel of actor.parcels) {
    const along = (1.2 + random() * 2.6) * ride.direction;
    const aside = (random() - 0.5) * 3.4;
    parcel.held = false;
    parcel.resting = false;
    parcel.velocity.set(at.ux * along + at.uz * aside, 1.4 + random() * 2, at.uz * along - at.ux * aside);
    parcel.spin.set(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(14);
  }
}

function tumble(parcel, delta) {
  const { object, velocity, spin } = parcel;
  velocity.y -= 9.8 * delta;
  object.position.addScaledVector(velocity, delta);
  object.rotation.x += spin.x * delta;
  object.rotation.y += spin.y * delta;
  object.rotation.z += spin.z * delta;
  const floor = terrainHeight(object.position.x, object.position.z) + parcel.height / 2;
  if (object.position.y > floor) return;
  object.position.y = floor;
  if (Math.abs(velocity.y) < 1.2) {
    // Comes to rest flat on the walk.
    parcel.resting = true;
    object.rotation.set(0, object.rotation.y, 0);
    return;
  }
  velocity.set(velocity.x * 0.45, -velocity.y * 0.3, velocity.z * 0.45);
  spin.multiplyScalar(0.4);
}
