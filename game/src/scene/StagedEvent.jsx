import { useCallback, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { GLTFLoader } from './modelLoader.js';
import { getKTX2Loader } from './ktx2.js';
import { normalizeNonmetallicCharacterMaterial } from './characterMaterials.js';
import { reach } from './wheelman.js';
import { buildWalkingStick, findMixamoBone } from './walkingStick.js';
import { gameDebug } from '../debug.js';
import { DANDY_MODEL_FILE, DANDY_MOTION_FILE } from '../world/dandies.js';
import { SAILOR_BOY_MODEL_FILE } from '../world/sailorBoy.js';
import { PEDESTRIAN_ARCHETYPES, PEDESTRIAN_STRAWHAT_MOTION_FILE } from '../world/pedestrianCatalog.js';
import { figureHeight } from '../world/figureHeights.js';
import { terrainHeight } from '../world/terrain.js';
import { arriveStaged, clearStaged, staged } from '../world/eventStaging.js';

// Draws the people of a staged street event (world/eventStaging.js): the one
// who walks up to the doctor, or the group the camera turns to. Every model
// and clip here is one the park has already loaded for its crowd.

// clips: [file, clip name]; no file means the model's own first clip.
// pace: walking speed in m/s.
const CAST = {
  man: {
    model: PEDESTRIAN_ARCHETYPES.m.modelPath, height: figureHeight('bowler-man'), pace: 1.6,
    clips: {
      walk: ['/models/ped-anim-walk.glb', 'Walk'],
      lie: ['/models/ped-anim-lie.glb', 'Lie Down'],
      sit: ['/models/ped-anim-sit-ground.glb', 'Sit Ground'],
    },
  },
  woman: {
    model: PEDESTRIAN_ARCHETYPES.w.modelPath, height: figureHeight('working-woman'), pace: 1.4,
    clips: { walk: ['/models/pedc-anim-walk.glb', 'Walk'] },
  },
  lady: {
    model: PEDESTRIAN_ARCHETYPES.l.modelPath, height: figureHeight('lilac-dress-woman'), pace: 1.4,
    clips: { walk: [PEDESTRIAN_STRAWHAT_MOTION_FILE, 'Walk'] },
  },
  oldMan: {
    model: '/models/cab-driver.glb', height: figureHeight('cab-driver'), pace: 1.3,
    clips: { walk: [PEDESTRIAN_STRAWHAT_MOTION_FILE, 'Walk'] },
  },
  // His clips are made for a cane in the right hand, so papers go in the left.
  gentleman: {
    model: DANDY_MODEL_FILE, height: figureHeight('tophat-dandy'), pace: 1.5, cane: true, propHand: 'Left',
    clips: { idle: [DANDY_MOTION_FILE, 'WalkingStickIdle'], walk: [DANDY_MOTION_FILE, 'WalkingStickWalk'] },
  },
  boy: {
    model: '/models/news-boy.glb', height: figureHeight('news-boy'), pace: 2.3,
    clips: { walk: ['/models/news-boy-motions.glb', 'Walk'] },
  },
  child: { model: SAILOR_BOY_MODEL_FILE, height: figureHeight('sailor-boy'), pace: 1.2, clips: {} },
};
const FILES = [...new Set(Object.values(CAST).flatMap((cast) => [cast.model, ...Object.values(cast.clips).map(([file]) => file)]))];

// Width, height, thickness and colour of what is held out to the doctor.
const PAPERS = {
  newspaper: [0.2, 0.28, 0.012, '#d9d2bd'],
  tract: [0.1, 0.16, 0.004, '#e4dcc4'],
  prescription: [0.1, 0.14, 0.003, '#efe9d8'],
  notebook: [0.085, 0.13, 0.014, '#2c2420'],
};
// Where he stops: ahead of the doctor and far enough aside to clear the card.
const STOP_AHEAD = 1.9;
const STOP_ASIDE = 1.2;
// The clips were made for about this walking speed.
const CLIP_PACE = 1.35;
const FLEE_PACE = 5;
const LEAVE_AFTER = 1.4;
const GONE_BEYOND = 24;
const TURN_SECONDS = 0.8;

const turnTo = (from, to, amount) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * amount;

function buildProp(kind) {
  if (kind === 'box') {
    // A bootblack's box: the kit inside, a foot rest on top.
    const wood = new THREE.MeshStandardMaterial({ color: '#5b3d24', roughness: 0.8 });
    const group = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.3), wood);
    const rest = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.2), wood);
    rest.position.y = 0.115;
    box.position.y = -0.2;
    rest.position.y -= 0.2;
    group.add(box, rest);
    return group;
  }
  const [width, height, depth, color] = PAPERS[kind];
  return new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    new THREE.MeshStandardMaterial({ color, roughness: 0.9 }),
  );
}

function buildActor(spec, files) {
  const cast = CAST[spec.cast];
  const gltf = files.get(cast.model);
  const figure = cloneSkeleton(gltf.scene);
  figure.scale.setScalar(cast.height);
  figure.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    node.frustumCulled = false;
    node.material = node.material.clone();
    normalizeNonmetallicCharacterMaterial(node.material);
  });
  const wrapper = new THREE.Group();
  wrapper.add(figure);
  wrapper.position.set(spec.x, 0, spec.z);
  wrapper.rotation.y = spec.yaw;
  const mixer = new THREE.AnimationMixer(figure);
  const actions = { idle: mixer.clipAction(gltf.animations[0]) };
  for (const [name, [file, clipName]] of Object.entries(cast.clips)) {
    const clip = files.get(file).animations.find((candidate) => candidate.name === clipName);
    if (clip) actions[name] = mixer.clipAction(clip);
  }
  for (const name of ['lie', 'sit']) {
    actions[name]?.setLoop(THREE.LoopOnce, 1);
    if (actions[name]) actions[name].clampWhenFinished = true;
  }
  const actor = {
    spec, cast, wrapper, figure, mixer, actions, action: null, clock: 0, gone: false, home: [spec.x, spec.z],
  };
  if (cast.cane) {
    actor.cane = buildWalkingStick();
    actor.caneHand = findMixamoBone(figure, 'RightHand');
    wrapper.add(actor.cane.group);
  }
  if (spec.prop) {
    const side = spec.prop === 'box' ? 'Left' : cast.propHand ?? 'Right';
    actor.prop = buildProp(spec.prop);
    actor.prop.traverse((node) => { node.castShadow = true; });
    actor.propSign = side === 'Left' ? 1 : -1;
    actor.arm = ['Arm', 'ForeArm', 'Hand'].map((part) => findMixamoBone(figure, `${side}${part}`));
  }
  // Already down when the doctor turns round: start the clip at its end.
  if (spec.pose === 'lie' && actions.lie) {
    play(actor, 'lie', 0.01);
    actions.lie.time = actions.lie.getClip().duration;
  } else play(actor, 'idle', 0.01);
  return actor;
}

function play(actor, name, blend, pace = 1) {
  const next = actor.actions[name] ?? actor.actions.idle;
  next.setEffectiveTimeScale(pace);
  if (actor.action === next) return;
  actor.action?.fadeOut(blend);
  next.reset().setEffectiveWeight(1).fadeIn(blend).play();
  next.setEffectiveTimeScale(pace);
  actor.action = next;
}

function disposeActor(actor) {
  actor.mixer.stopAllAction();
  actor.figure.traverse((node) => node.material?.dispose?.());
  actor.cane?.dispose();
  actor.prop?.traverse((node) => {
    node.geometry?.dispose();
    node.material?.dispose();
  });
}

export default function StagedEvent() {
  const gl = useThree((state) => state.gl);
  const withLoaders = useCallback((loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.setKTX2Loader(getKTX2Loader(gl));
  }, [gl]);
  const loaded = useLoader(GLTFLoader, FILES, withLoaders);
  const scene = useMemo(() => ({
    root: new THREE.Group(),
    files: new Map(FILES.map((file, index) => [file, loaded[index]])),
    staging: null,
    actors: [],
    turn: 0,
  }), [loaded]);

  const empty = useCallback(() => {
    for (const actor of scene.actors) {
      scene.root.remove(actor.wrapper);
      if (actor.prop) scene.root.remove(actor.prop);
      disposeActor(actor);
    }
    scene.actors = [];
  }, [scene]);
  useEffect(() => empty, [empty]);

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.1);
    const current = staged.current;
    if (scene.staging !== current) {
      empty();
      scene.staging = current;
      scene.turn = current?.turn ? TURN_SECONDS : 0;
      for (const spec of current?.figures ?? []) {
        const actor = buildActor(spec, scene.files);
        scene.actors.push(actor);
        scene.root.add(actor.wrapper);
        if (actor.prop) scene.root.add(actor.prop);
      }
    }
    if (!current) return;

    const [px, py, pz] = gameDebug.player.position;
    const yaw = gameDebug.look?.yaw ?? 0;
    const ahead = [-Math.sin(yaw), -Math.cos(yaw)];
    const right = [Math.cos(yaw), -Math.sin(yaw)];
    // In the park the ground is the terrain. On the streets, where pavement
    // and roadway differ, figures stand at the height of the doctor's feet.
    // The reported position is already at his feet, less a small float.
    const feet = py - 0.04;
    const onTerrain = Math.abs(terrainHeight(px, pz) - feet) < 0.3;
    const groundAt = (x, z) => (onTerrain ? terrainHeight(x, z) : feet);

    let present = 0;
    for (const actor of scene.actors) {
      if (actor.gone) continue;
      present += 1;
      const { spec, cast, wrapper } = actor;
      const toPlayer = Math.atan2(px - wrapper.position.x, pz - wrapper.position.z);
      const away = Math.hypot(px - wrapper.position.x, pz - wrapper.position.z);
      const walk = (x, z, pace) => {
        const dx = x - wrapper.position.x;
        const dz = z - wrapper.position.z;
        const left = Math.hypot(dx, dz);
        const step = Math.min(left, pace * delta);
        wrapper.position.x += (dx / (left || 1)) * step;
        wrapper.position.z += (dz / (left || 1)) * step;
        wrapper.rotation.y = turnTo(wrapper.rotation.y, Math.atan2(dx, dz), Math.min(1, delta * 8));
        play(actor, 'walk', 0.25, pace / CLIP_PACE);
        return left - step;
      };

      if (current.phase === 'arriving' && spec.lead) {
        // Round the doctor's side first, then to the stopping place, and
        // always faster than he is walking, so he cannot be outpaced.
        const [vx, , vz] = gameDebug.player.velocity;
        const pace = Math.max(cast.pace, Math.hypot(vx, vz) + 1.4);
        const along = (wrapper.position.x - px) * ahead[0] + (wrapper.position.z - pz) * ahead[1];
        const forward = along < 0.2 ? 0.4 : STOP_AHEAD;
        const aside = current.side * (along < 0.2 ? STOP_ASIDE + 0.2 : STOP_ASIDE);
        const left = walk(px + ahead[0] * forward + right[0] * aside, pz + ahead[1] * forward + right[1] * aside, pace);
        if (along >= 0.2 && left < 0.2) arriveStaged();
      } else if (current.phase === 'resolved' && (spec.flees || (spec.lead && current.act === 'approach'))) {
        actor.clock += delta;
        if (spec.flees || actor.clock > LEAVE_AFTER) {
          // Back the way he came; the pickpocket simply runs from the doctor.
          const [hx, hz] = spec.flees ? [wrapper.position.x - px, wrapper.position.z - pz] : [actor.home[0] - px, actor.home[1] - pz];
          const span = Math.hypot(hx, hz) || 1;
          walk(wrapper.position.x + (hx / span) * 10, wrapper.position.z + (hz / span) * 10, spec.flees ? FLEE_PACE : cast.pace);
          if (away > GONE_BEYOND) {
            actor.gone = true;
            wrapper.visible = false;
            if (actor.prop) actor.prop.visible = false;
          }
        } else wrapper.rotation.y = turnTo(wrapper.rotation.y, toPlayer, Math.min(1, delta * 5));
      } else if (spec.pose === 'lie') {
        // Attended, he is left sitting up.
        if (current.choice === 'attend') play(actor, 'sit', 1.2);
        if (current.choice === 'attend' && actor.action === actor.actions.sit && actor.clock === 0) {
          actor.clock = 1;
          actor.action.time = actor.action.getClip().duration;
        }
      } else {
        play(actor, 'idle', 0.3);
        if (spec.lead) wrapper.rotation.y = turnTo(wrapper.rotation.y, toPlayer, Math.min(1, delta * 5));
      }

      wrapper.position.y = groundAt(wrapper.position.x, wrapper.position.z);
      actor.mixer.update(delta);
      wrapper.updateWorldMatrix(true, true);
      actor.cane?.update(actor.caneHand, wrapper);

      if (actor.prop) {
        const forward = new THREE.Vector3(0, 0, 1).transformDirection(wrapper.matrixWorld);
        const out = new THREE.Vector3(actor.propSign, 0, 0).transformDirection(wrapper.matrixWorld);
        const hand = actor.arm[2];
        if (spec.prop === 'box') {
          // Hangs from his hand by its strap.
          hand.getWorldPosition(actor.prop.position);
          actor.prop.rotation.set(0, wrapper.rotation.y, 0);
        } else {
          // Held out to the doctor while standing; carried lower on the move.
          const offered = actor.action === actor.actions.idle;
          const target = wrapper.localToWorld(new THREE.Vector3(
            actor.propSign * 0.14, (offered ? 0.7 : 0.6) * cast.height, offered ? 0.36 : 0.22,
          ));
          reach(...actor.arm, target, out.clone().addScaledVector(forward, -0.5).setY(-0.9));
          hand.getWorldPosition(actor.prop.position).addScaledVector(forward, 0.05).setY(actor.prop.position.y + 0.07);
          actor.prop.rotation.set(-0.35, wrapper.rotation.y, 0, 'YXZ');
        }
      }
    }

    // The camera turns to the scene as the card opens, leaving it beside the
    // card and not behind it.
    if (scene.turn > 0 && gameDebug.setLook && scene.actors[0]) {
      const anchor = scene.actors[0].wrapper.position;
      const amount = Math.min(1, delta / scene.turn);
      scene.turn -= delta;
      gameDebug.setLook(
        turnTo(gameDebug.look.yaw, Math.atan2(px - anchor.x, pz - anchor.z) + current.side * 0.5, amount),
        gameDebug.look.pitch + (0.16 - gameDebug.look.pitch) * amount,
      );
    }

    // Everyone has left, or the doctor has: the staging is over.
    const anchor = scene.actors[0]?.wrapper.position;
    const far = anchor ? Math.hypot(px - anchor.x, pz - anchor.z) : Infinity;
    if (present === 0 || far > GONE_BEYOND * 2) clearStaged();
  });

  return <primitive object={scene.root} />;
}
