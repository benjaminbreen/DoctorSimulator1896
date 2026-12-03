import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useLoader } from '@react-three/fiber';
import { GLTFLoader } from './modelLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { CapsuleCollider, RigidBody } from '@react-three/rapier';
import { gameDebug } from '../debug.js';
import { removeAgent, reportAgent } from '../world/agents.js';
import { clearActorImpacts, takeActorImpacts } from '../world/actorImpacts.js';
import {
  confrontationFor,
  provokeConfrontation,
  releaseConfrontation,
  stepConfrontation,
} from '../world/confrontation.js';
import { grievanceAgainst } from '../world/grievances.js';
import { raiseHawk, raiseNewsboyCry } from '../world/outcry.js';
import { getInteraction } from '../world/interaction.js';
import { dampAngle } from '../movement/mathUtils.js';
import { hashString } from '../world/npcIdentity.js';
import {
  POSTED_NPCS,
  postedNpcsForZone,
} from '../world/postedNpcs.js';
import { parkDistrictFor } from '../world/parkDistricts.js';
import { normalizeNonmetallicCharacterMaterial } from './characterMaterials.js';
import { restoreLoopingIdle } from './characterGestures.js';
import { updateNpcAnimation } from './npcAnimationThrottle.js';

const AMBIENT_GAP = 11;
// Inside this and he calls to you; after a cry, this long before another.
const PITCH_RANGE = 8;
const PITCH_GAP = 75;

function withMeshopt(loader) {
  loader.setMeshoptDecoder(MeshoptDecoder);
}

function buildActor(spec, modelGltf) {
  const wrapper = new THREE.Group();
  const figure = cloneSkeleton(modelGltf.scene);
  figure.name = spec.id;
  figure.scale.setScalar(spec.height);
  figure.traverse((node) => {
    if (!node.isMesh && !node.isSkinnedMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    node.frustumCulled = false;
    const source = Array.isArray(node.material) ? node.material : [node.material];
    node.material = Array.isArray(node.material)
      ? source.map((material) => material?.clone?.() ?? material)
      : node.material?.clone?.() ?? node.material;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      normalizeNonmetallicCharacterMaterial(material);
      if (!material) continue;
      material.transparent = false;
      material.opacity = 1;
      material.depthWrite = true;
      material.needsUpdate = true;
    }
  });
  wrapper.add(figure);
  // The rigid body carries the world position; the wrapper stays at its local
  // origin or the figure is placed twice over.
  wrapper.rotation.y = spec.yaw;

  const mixer = new THREE.AnimationMixer(figure);
  const clips = modelGltf.animations;
  const actions = Object.fromEntries(clips.map((clip) => [clip.name, mixer.clipAction(clip)]));
  const idle = actions[spec.idleClip] ?? mixer.clipAction(clips[0]);
  idle.setLoop(THREE.LoopRepeat, Infinity).play();
  return {
    spec,
    wrapper,
    figure,
    mixer,
    actions,
    idle,
    active: null,
    gestureUntil: 0,
    nextAmbientAt: AMBIENT_GAP + (hashString(spec.id) % 900) / 100,
    // Staggered, so walking down the block is not two men shouting at once.
    nextPitchAt: 6 + (hashString(spec.id) % 1700) / 100,
    ambientIndex: 0,
    scoldedCount: 0,
    body: null,
    confrontPose: null,
    worldX: spec.position[0],
    worldZ: spec.position[2],
  };
}

const openingIds = new Set(['plaza-pushcart-vendor', 'central-park-south-hackman', 'scholars-gate-newsboy']);
const openingPeople = POSTED_NPCS.filter(spec => openingIds.has(spec.id));
const openingFiles = openingPeople.map(spec => spec.modelFile);

export function preloadOpeningPeople() {
  useLoader.preload(GLTFLoader, openingFiles, withMeshopt);
}

function districtPeople(district) {
  if (!district) return POSTED_NPCS;
  return POSTED_NPCS.filter(spec => !openingIds.has(spec.id) && parkDistrictFor(spec.position).id === district);
}

// The same lists PostedNpcs asks for, so a streamed district mounts without suspending.
export function preloadPostedPeople(district) {
  const specs = districtPeople(district);
  useLoader.preload(GLTFLoader, specs.map(spec => spec.modelFile), withMeshopt);
  useLoader.preload(GLTFLoader, specs.map(spec => spec.motionFile), withMeshopt);
}

function PostedMotions({ actors, files }) {
  const motions = useLoader(GLTFLoader, files, withMeshopt);
  useEffect(() => {
    actors.forEach((actor, index) => {
      for (const clip of motions[index].animations) {
        actor.actions[clip.name] ??= actor.mixer.clipAction(clip);
      }
    });
  }, [actors, motions]);
  return null;
}

export default function PostedNpcs({ runtime, opening = false, district, motionReady = true }) {
  const specs = useMemo(() => opening ? openingPeople : districtPeople(district), [opening, district]);
  const models = useMemo(() => opening ? openingFiles : specs.map(spec => spec.modelFile), [opening, specs]);
  const motionFiles = useMemo(() => specs.map(spec => spec.motionFile), [specs]);
  const modelGltfs = useLoader(GLTFLoader, models, withMeshopt);
  const actors = useMemo(
    () => specs.map((spec, index) => buildActor(spec, modelGltfs[index])),
    [modelGltfs, specs],
  );

  // Rebuilt only when the zone changes; a fresh Set every frame is exactly
  // the per-frame garbage the crowd loop is careful to avoid.
  const activeIds = useMemo(
    () => new Set(postedNpcsForZone(runtime.values.zone).map((npc) => npc.id)),
    [runtime.values.zone],
  );

  const animationFrame = useRef(0);
  useFrame((state, delta) => {
    const step = Math.min(delta, 0.1);
    animationFrame.current += 1;
    const now = state.clock.elapsedTime;
    const player = gameDebug.player.position;
    const conversation = getInteraction().using;
    const speakingId = conversation?.kind === 'conversation' ? conversation.agentId : null;
    for (const [index, actor] of actors.entries()) {
      const visible = activeIds.has(actor.spec.id);
      actor.wrapper.visible = visible;
      if (!visible) {
        actor.animationPending = 0;
        removeAgent(actor.spec.id);
        releaseConfrontation(actor.spec.id);
        continue;
      }
      // A robbed vendor argues at the thief instead of idling pleasantly.
      // Checked by serial so one theft triggers one outburst, not a loop.
      const grievance = grievanceAgainst(actor.spec.id);
      if (grievance && grievance.count !== actor.scoldedCount) {
        actor.scoldedCount = grievance.count;
        const scold = actor.actions.StandingArguing;
        if (scold) {
          actor.idle.fadeOut(0.12);
          scold.reset().setLoop(THREE.LoopOnce, 1).fadeIn(0.1).play();
          scold.clampWhenFinished = true;
          actor.active = scold;
          actor.gestureUntil = now + scold.getClip().duration + 0.08;
        }
      } else if (!grievance) {
        actor.scoldedCount = 0;
      }
      // An idle habit now and then, so a posted figure is not a statue. The
      // newsboy's rig carries none, and simply keeps his idle.
      if (actor.active && now >= actor.gestureUntil) {
        restoreLoopingIdle(actor.mixer, actor.idle, actor.active);
        actor.active = null;
        actor.nextAmbientAt = now + AMBIENT_GAP;
      } else if (!actor.active && actor.spec.ambientClips.length > 0 && now >= actor.nextAmbientAt) {
        const name = actor.spec.ambientClips[actor.ambientIndex % actor.spec.ambientClips.length];
        const next = actor.actions[name];
        actor.ambientIndex += 1;
        if (next) {
          actor.idle.fadeOut(0.16);
          next.reset().setLoop(THREE.LoopOnce, 1).fadeIn(0.14).play();
          next.clampWhenFinished = true;
          actor.active = next;
          actor.gestureUntil = now + next.getClip().duration + 0.08;
        } else {
          actor.nextAmbientAt = now + AMBIENT_GAP;
        }
      }
      // A trade is called, not waited on: come inside the pitch and he says
      // his piece. The gap is long — a man shouting at you every ten seconds
      // is scenery, and worse than silence.
      if (!confrontationFor(actor.spec.id) && !actor.confrontPose
        && speakingId !== actor.spec.id && now >= actor.nextPitchAt) {
        const range = Math.hypot(player[0] - actor.worldX, player[2] - actor.worldZ);
        if (range <= PITCH_RANGE) {
          const cried = actor.spec.role === 'newsboy'
            ? raiseNewsboyCry({
              hour: runtime.values.timeOfDay,
              paper: actor.spec.paper,
              speaker: actor.spec.dialogueName,
              anchorId: actor.spec.id,
              // Constant per boy: the headline turns over with the hour, and
              // two boys on the same paper are never on the same one.
              seed: hashString(actor.spec.id),
            })
            : raiseHawk({
              archetype: actor.spec.archetype,
              speaker: actor.spec.dialogueName,
              sells: actor.spec.sells ?? [],
              anchorId: actor.spec.id,
              seed: Math.round(now),
            });
          // Only a cry that was actually heard resets the gap; one dropped by
          // a louder event should be tried again shortly.
          actor.nextPitchAt = now + (cried ? PITCH_GAP : 4);
        }
      }

      // Hit by a thrown object, he leaves the cart to have it out. The cart
      // stays where it is; he goes back to it when he has finished.
      for (const impact of takeActorImpacts(actor.spec.id)) {
        if (impact.cause !== 'projectile') continue;
        provokeConfrontation(actor.spec.id, {
          itemLabel: impact.itemLabel,
          archetype: actor.spec.archetype,
          name: actor.spec.dialogueName,
          dialogueId: actor.spec.id,
          now,
        });
      }
      const march = confrontationFor(actor.spec.id)
        ? stepConfrontation(actor.spec.id, {
          x: actor.worldX,
          z: actor.worldZ,
          playerX: player[0],
          playerZ: player[2],
          delta,
          now,
        })
        : null;
      if (march) {
        actor.worldX = march.x;
        actor.worldZ = march.z;
        actor.wrapper.rotation.y = march.yaw;
        const name = march.walking ? 'Walk' : 'StandingArguing';
        if (actor.confrontPose !== name) {
          actor.confrontPose = name;
          const next = actor.actions[name];
          if (next) {
            actor.active?.fadeOut(0.15);
            actor.idle.fadeOut(0.15);
            next.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.15).play();
            actor.active = next;
            actor.gestureUntil = Infinity;
          }
        }
      } else if (actor.confrontPose) {
        actor.confrontPose = null;
        actor.gestureUntil = 0;
        actor.worldX = actor.spec.position[0];
        actor.worldZ = actor.spec.position[2];
        actor.wrapper.rotation.y = actor.spec.yaw ?? 0;
        releaseConfrontation(actor.spec.id);
        restoreLoopingIdle(actor.mixer, actor.idle, actor.active);
        actor.active = null;
      }
      // Spoken to, he turns from the cart to the customer, and turns back
      // when the talk ends. A confrontation owns the facing while it runs.
      if (!march && !actor.confrontPose) {
        const facing = speakingId === actor.spec.id
          ? Math.atan2(
            player[0] - actor.worldX,
            player[2] - actor.worldZ,
          )
          : actor.spec.yaw ?? 0;
        actor.wrapper.rotation.y = dampAngle(actor.wrapper.rotation.y, facing, 7, step);
      }
      actor.body?.setNextKinematicTranslation({
        x: actor.worldX, y: actor.spec.position[1], z: actor.worldZ,
      });

      updateNpcAnimation(
        actor,
        step,
        (actor.worldX - player[0]) ** 2 + (actor.worldZ - player[2]) ** 2,
        animationFrame.current,
        index,
      );
      actor.figure.rotation.x = 0;
      actor.figure.rotation.z = 0;
      reportAgent(
        actor.spec.id,
        actor.worldX,
        actor.worldZ,
        0.42,
        {
          kind: 'pedestrian',
          gender: 'male',
          velocity: [0, 0],
          // Witness memory reads this to tell an owner from a bystander.
          ...(actor.spec.ownsId ? { ownsId: actor.spec.ownsId } : {}),
          ...(actor.spec.sells ? { sells: actor.spec.sells } : {}),
          ...(actor.spec.paper ? { paper: actor.spec.paper } : {}),
          dialogueId: actor.spec.id,
          dialogueName: actor.spec.dialogueName,
          dialogueContext: {
            archetype: actor.spec.archetype,
            role: actor.spec.role,
            activity: actor.spec.activity,
            hour: runtime.values.timeOfDay,
            place: runtime.values.zone,
            seed: hashString(actor.spec.id),
          },
        },
      );
    }
  });

  useEffect(() => () => {
    for (const actor of actors) {
      removeAgent(actor.spec.id);
      clearActorImpacts(actor.spec.id);
      releaseConfrontation(actor.spec.id);
      actor.mixer.stopAllAction();
      actor.figure.traverse((node) => {
        if (!node.isMesh && !node.isSkinnedMesh) return;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        materials.forEach((material) => material?.dispose?.());
      });
    }
  }, [actors]);

  return <>
    {motionReady && motionFiles.length > 0 && <Suspense fallback={null}>
      <PostedMotions actors={actors} files={motionFiles} />
    </Suspense>}
    {actors.map((actor) => (
    <RigidBody
      key={actor.spec.id}
      ref={(node) => { actor.body = node; }}
      // Kinematic rather than fixed: a pelted vendor leaves his cart to
      // complain, and his collider has to go with him.
      type="kinematicPosition"
      colliders={false}
      position={[actor.spec.position[0], actor.spec.position[1], actor.spec.position[2]]}
      userData={{ gameKind: 'pedestrian', actorId: actor.spec.id }}
    >
      <primitive object={actor.wrapper} />
      <CapsuleCollider args={[0.5, 0.26]} position={[0, 0.82, 0]} />
    </RigidBody>
    ))}
  </>;
}
