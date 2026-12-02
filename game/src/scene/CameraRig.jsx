import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import {
  computeEyeTarget,
  clampPitch,
  occlusionLimit,
  heroFollowYaw,
  heroLookAhead,
  responsiveCameraBoom,
} from '../camera/cameraMath.js';
import { damp, clamp } from '../movement/mathUtils.js';
import { gameDebug } from '../debug.js';
import { getInteraction } from '../world/interaction.js';
import { consultationSeatFraming, examReach, seatFov } from '../consultation/seatFraming.js';
import { instrumentFov, resetInstrumentZoom } from '../instruments/viewFraming.js';
import { examineDistance, resetExamineDistance } from '../examine/framing.js';

const ANCHOR_HEIGHT = 1.45;
const EYE_HEIGHT = 1.62;
const MAX_DT = 1 / 30;
// Scratch, so the focus ease allocates nothing per frame.
const scratchPosition = new THREE.Vector3();
const scratchTarget = new THREE.Vector3();
const MODES = ['shoulder', 'first', 'overhead', 'hero'];

// Four camera modes on the Darwin pattern, cycled with M: over-the-shoulder
// orbit (default), first person, overhead, and hero (follows the player's
// facing instead of the mouse).
export default function CameraRig({ room, runtime, look, keyboard, heightAt = null }) {
  const camera = useThree((state) => state.camera);
  const scene = useThree((state) => state.scene);
  const viewportSize = useThree((state) => state.size);
  const smoothedRef = useRef(null);
  // Where the camera has eased to while an instrument is in use.
  const focusRef = useRef({
    position: new THREE.Vector3(),
    target: new THREE.Vector3(),
    armed: false,
  });
  const heroRef = useRef({
    yaw: 0,
    pitch: null,
    lastLookYaw: 0,
    lastLookRevision: 0,
    lastOrbitTime: -Infinity,
  });
  const cycleLatch = useRef(true);
  const recenterLatch = useRef(false);
  const lastMode = useRef(null);
  const occlusionBoxes = useMemo(
    () => [
      ...room.wallBoxes,
      ...(room.ceiling ? [room.ceiling] : []),
      // Dynamic pieces are left out: these boxes are read as fixed, and a
      // pushed chair would occlude from where it used to stand.
      ...room.furnitureBoxes.filter(
        (item) => item.collider !== false && !item.dynamic && item.cameraOccluder !== false,
      ),
    ],
    [room],
  );

  // Exposed for headless checks: with the camera you can project a known world
  // size to pixels and settle what the render is actually showing, and the
    // scene lets a check walk the real graph instead of guessing from a frame.
  useEffect(() => {
    gameDebug.camera = camera;
    gameDebug.scene = scene;
  }, [camera, scene]);

  useFrame((frame, delta) => {
    const dt = Math.min(delta, MAX_DT);
    const values = runtime.values;

    // Instrument mode takes the camera off the player and walks it to the
    // framing pose stored on the apparatus; a running consultation does the
    // same toward the doctor's chair. Eased rather than cut, so the player
    // keeps their bearings and can see which thing they stepped up to.
    const using = getInteraction().using;
    const seat = using?.framing ? null : consultationSeatFraming();
    const framing = using?.framing ?? seat;
    if (framing) {
      const focus = focusRef.current;
      const kind = seat || using?.kind === 'seat'
        ? 'seat'
        : (using?.kind === 'examine' ? 'examine' : 'instrument');
      const focusKey = framing.key ?? (kind === 'seat' ? kind : using?.id);
      if (!focus.armed || focus.key !== focusKey) {
        // Start the ease from wherever the camera already is.
        focus.armed = true;
        focus.kind = kind;
        focus.key = focusKey;
        focus.settled = false;
        focus.position.copy(camera.position);
        focus.target.set(...framing.target);
        if (kind === 'instrument') resetInstrumentZoom();
        if (kind === 'examine') resetExamineDistance();
      }
      const blend = 1 - Math.exp(-dt * 6);
      focus.position.lerp(scratchPosition.set(...framing.position), blend);
      camera.position.copy(focus.position);

      if (focus.settled && kind === 'examine') {
        // An examination orbits the thing instead of turning in place: drag
        // swings the eye around it, the wheel walks in and out. The angles are
        // the same yaw/pitch the other views use, so the drag feels identical.
        look.look.pitch = clamp(look.look.pitch, -0.35, 1.25);
        const pitch = -look.look.pitch;
        const yaw = look.look.yaw;
        const cos = Math.cos(pitch);
        const reach = (framing.radius ?? 0.6) * examineDistance();
        const [tx, ty, tz] = framing.target;
        camera.position.set(
          tx + Math.sin(yaw) * cos * reach,
          ty - Math.sin(pitch) * reach,
          tz + Math.cos(yaw) * cos * reach,
        );
        camera.lookAt(tx, ty, tz);
      } else if (focus.settled && framing.orbit) {
        // The examination reading orbits the patient: drag swings the eye
        // within clamped bounds, the wheel walks in and out. Yaw is held
        // near the frontal approach so the orbit never leaves the room.
        look.look.pitch = clamp(look.look.pitch, -0.12, 0.42);
        let yawOffset = look.look.yaw - (focus.baseYaw ?? look.look.yaw);
        while (yawOffset > Math.PI) yawOffset -= Math.PI * 2;
        while (yawOffset < -Math.PI) yawOffset += Math.PI * 2;
        yawOffset = clamp(yawOffset, -0.65, 0.65);
        look.look.yaw = (focus.baseYaw ?? look.look.yaw) + yawOffset;
        const pitch = -look.look.pitch;
        const yaw = look.look.yaw;
        const cos = Math.cos(pitch);
        const reach = examReach();
        const [tx, ty, tz] = framing.target;
        camera.position.set(
          tx + Math.sin(yaw) * cos * reach,
          ty - Math.sin(pitch) * reach,
          tz + Math.cos(yaw) * cos * reach,
        );
        camera.lookAt(tx, ty, tz);
      } else if (focus.settled && !framing.staticAim) {
        // Seated and instrument views share a fixed eye: drag changes aim and
        // the wheel changes field of view, without moving the player.
        const pitchLimit = kind === 'seat' ? [-0.55, 0.8] : [-0.95, 0.95];
        look.look.pitch = clamp(look.look.pitch, pitchLimit[0], pitchLimit[1]);
        const pitch = -look.look.pitch;
        const yaw = look.look.yaw;
        const cos = Math.cos(pitch);
        camera.lookAt(
          focus.position.x - Math.sin(yaw) * cos,
          focus.position.y + Math.sin(pitch),
          focus.position.z - Math.cos(yaw) * cos,
        );
      } else {
        focus.target.lerp(scratchTarget.set(...framing.target), blend);
        camera.lookAt(focus.target);
        // A static framing (the examination reading) never hands aim over;
        // it keeps easing toward its fixed target instead.
        if (!framing.staticAim && focus.position.distanceTo(scratchPosition) < 0.06) {
          // Arrived: hand the aim to the player exactly where the ease left
          // it, so control begins without a jump.
          const dx = focus.target.x - focus.position.x;
          const dy = focus.target.y - focus.position.y;
          const dz = focus.target.z - focus.position.z;
          look.set(Math.atan2(-dx, -dz), -Math.atan2(dy, Math.hypot(dx, dz)));
          // An orbiting framing swings around this approach: with the look
          // yaw convention, the same angle also spells the eye's offset side.
          focus.baseYaw = Math.atan2(-dx, -dz);
          focus.settled = true;
        }
      }

      // An examination holds its long lens: the wheel dollies instead, so the
      // object's perspective does not change as you draw closer.
      const baseFov = room.exterior ? values.fov : values.interiorFov;
      const fovTarget = kind === 'seat'
        ? (using?.kind === 'seat' ? framing.fov ?? baseFov : seatFov())
        : kind === 'examine'
          ? framing.fov ?? baseFov
          : instrumentFov(framing.fov ?? baseFov);
      const nextFov = damp(camera.fov, fovTarget, 9, dt);
      if (camera.fov !== nextFov) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }
      smoothedRef.current = null;
      // Instrument framings are first-person and hide the figure; a framing
      // that stages the player (the smoking ritual) keeps them on screen.
      gameDebug.player.visible = framing.showPlayer === true;
      return;
    }
    const leavingFocus = focusRef.current.armed;
    if (leavingFocus) {
      focusRef.current.armed = false;
      smoothedRef.current = null;
      const baseFov = room.exterior ? values.fov : values.interiorFov;
      if (camera.fov !== baseFov) {
        camera.fov = baseFov;
        camera.updateProjectionMatrix();
      }
    }

    // The shot harness drives the camera directly; damping and occlusion
    // would fight it, so nothing else runs on those frames.
    const free = gameDebug.freeCamera;
    if (free) {
      const cos = Math.cos(free.pitch);
      camera.position.set(free.position[0], free.position[1], free.position[2]);
      camera.lookAt(
        free.position[0] - Math.sin(free.yaw) * cos,
        free.position[1] + Math.sin(free.pitch),
        free.position[2] - Math.cos(free.yaw) * cos,
      );
      smoothedRef.current = null;
      gameDebug.stats.cameraYaw = free.yaw;
      gameDebug.stats.cameraDistance = 0;
      return;
    }

    if (keyboard?.state.cycleCamera) {
      if (!cycleLatch.current) {
        cycleLatch.current = true;
        const next = MODES[(MODES.indexOf(values.cameraMode) + 1) % MODES.length];
        runtime.set('cameraMode', next);
      }
    } else {
      cycleLatch.current = false;
    }

    const mode = MODES.includes(values.cameraMode) ? values.cameraMode : 'shoulder';
    if (mode !== lastMode.current) {
      const previous = lastMode.current;
      const hero = heroRef.current;
      if (previous === 'hero') {
        hero.pitch = look.look.pitch;
        // Shoulder mode should inherit the view the player was just using,
        // rather than snapping back to its pre-hero mouse yaw.
        look.set(hero.yaw, hero.pitch);
      }
      smoothedRef.current = null;
      if (mode === 'hero') {
        hero.yaw = gameDebug.player.yaw;
        if (hero.pitch === null) hero.pitch = values.heroDefaultPitch;
        look.set(look.look.yaw, hero.pitch);
        hero.lastLookYaw = look.look.yaw;
        hero.lastLookRevision = look.look.revision ?? 0;
        hero.lastOrbitTime = -Infinity;
      }
      lastMode.current = mode;
    }

    look.look.pitch = clampPitch(look.look.pitch, values);
    const playerPos = gameDebug.player.position;
    const postureHeight = clamp(
      Number(gameDebug.player.cameraHeight) || ANCHOR_HEIGHT,
      0.4,
      ANCHOR_HEIGHT,
    );
    gameDebug.player.visible = mode !== 'first';

    if (mode === 'first') {
      // Mouse-down pitch looks down, matching the third-person feel.
      const pitch = -look.look.pitch;
      const yaw = look.look.yaw;
      const cos = Math.cos(pitch);
      const eyeHeight = postureHeight + (EYE_HEIGHT - ANCHOR_HEIGHT);
      camera.position.set(playerPos[0], playerPos[1] + eyeHeight, playerPos[2]);
      camera.lookAt(
        playerPos[0] - Math.sin(yaw) * cos,
        playerPos[1] + eyeHeight + Math.sin(pitch),
        playerPos[2] - Math.cos(yaw) * cos,
      );
      gameDebug.stats.cameraYaw = yaw;
      gameDebug.stats.cameraDistance = 0;
      return;
    }

    if (mode === 'overhead') {
      const height = values.overheadHeight * values.overheadZoom;
      const target = [playerPos[0], playerPos[1] + height, playerPos[2] + 0.01];
      let smoothed = smoothedRef.current;
      if (!smoothed) {
        smoothed = smoothedRef.current = { eye: [...target], look: [...playerPos], distance: height };
      }
      smoothed.eye[0] = damp(smoothed.eye[0], target[0], values.positionDamping, dt);
      smoothed.eye[1] = damp(smoothed.eye[1], target[1], values.yDamping, dt);
      smoothed.eye[2] = damp(smoothed.eye[2], target[2], values.positionDamping, dt);
      smoothed.look[0] = damp(smoothed.look[0], playerPos[0], values.positionDamping, dt);
      smoothed.look[1] = damp(smoothed.look[1], playerPos[1], values.yDamping, dt);
      smoothed.look[2] = damp(smoothed.look[2], playerPos[2], values.positionDamping, dt);
      camera.position.set(smoothed.eye[0], smoothed.eye[1], smoothed.eye[2]);
      camera.lookAt(smoothed.look[0], smoothed.look[1], smoothed.look[2]);
      gameDebug.stats.cameraYaw = look.look.yaw;
      gameDebug.stats.cameraDistance = height;
      return;
    }

    const ladder = gameDebug.player.traversal?.motion.item;
    if (ladder?.alleyViewZ !== undefined) {
      // Look down the alley when the normal shoulder boom would sit in a wall.
      const previous = smoothedRef.current;
      const targetY = playerPos[1] + 1.45;
      const y = previous?.ladderId === ladder.id ? damp(previous.eye[1], targetY, 16, dt) : targetY;
      const eye = [ladder.low[0], y, ladder.alleyViewZ];
      const target = [playerPos[0], playerPos[1] + 0.88, playerPos[2]];
      const distance = Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]);
      smoothedRef.current = { eye, look: target, distance, ladderId: ladder.id };
      camera.position.set(...eye);
      camera.lookAt(...target);
      gameDebug.stats.cameraDistance = distance;
      return;
    }

    const recenter = keyboard.state.recenterCamera && !recenterLatch.current;
    recenterLatch.current = keyboard.state.recenterCamera;
    if (recenter) {
      const facing = gameDebug.player.yaw;
      look.set(facing, look.look.pitch);
      // A deliberate recenter can reverse the boom by 180 degrees. Start at
      // the new angle so the eye never travels through the doctor's face.
      smoothedRef.current = null;
      const hero = heroRef.current;
      hero.yaw = facing;
      hero.lastLookYaw = facing;
      hero.lastLookRevision = look.look.revision;
      hero.lastOrbitTime = -Infinity;
    }

    // Shoulder remains a direct mouse orbit. Hero holds a world-space yaw so
    // a manual orbit stays put, then recentres only after movement resumes.
    let yaw = look.look.yaw;
    let pitch = look.look.pitch;
    let side = values.shoulderSide;
    let up = values.shoulderUp;
    let back = values.shoulderBack;
    let zoom = values.cameraZoom;
    let positionDamping = values.positionDamping;
    let yDamping = values.yDamping;
    let occlusionReturn = values.occlusionReturn;
    let collisionRadius = camera.near;
    let lookPoint = playerPos;
    if (mode === 'hero') {
      const hero = heroRef.current;
      const revision = look.look.revision ?? 0;
      let manualDelta = 0;
      if (revision !== hero.lastLookRevision) {
        manualDelta = look.look.yaw - hero.lastLookYaw;
        hero.lastOrbitTime = frame.clock.elapsedTime;
      }
      hero.lastLookYaw = look.look.yaw;
      hero.lastLookRevision = revision;

      const velocity = gameDebug.player.velocity ?? [0, 0, 0];
      const speed = Math.hypot(velocity[0], velocity[2]);
      const speedFraction = clamp(speed / Math.max(0.01, values.runSpeed), 0, 1);
      const runBlend = clamp((speed - values.walkSpeed) / Math.max(values.runSpeed - values.walkSpeed, 0.01), 0, 1);
      const idleSeconds = frame.clock.elapsedTime - hero.lastOrbitTime;
      hero.yaw = heroFollowYaw({
        cameraYaw: hero.yaw, playerYaw: gameDebug.player.yaw, manualDelta,
        idleSeconds, moving: speed > 0.15, speedFraction, sprint: runBlend,
        followRate: values.heroFollowRate, recenterDelay: values.heroRecenterDelay, dt,
      });
      if (speedFraction > 0.07 && idleSeconds > values.heroRecenterDelay) {
        const resume = THREE.MathUtils.smoothstep(idleSeconds - values.heroRecenterDelay, 0, 0.7);
        look.look.pitch = damp(look.look.pitch, values.heroDefaultPitch, speedFraction * 1.15 * resume, dt);
      }
      hero.pitch = look.look.pitch;
      pitch = clamp(hero.pitch * 0.82 - 0.02, -0.36, 1);
      yaw = hero.yaw;
      side = values.heroSide;
      up = values.heroUp + 0.12 * runBlend;
      back = values.heroBack + 0.55 * runBlend;
      zoom = values.heroZoom;
      positionDamping = values.heroPositionDamping;
      yDamping = values.heroYDamping;
      occlusionReturn = values.heroOcclusionReturn;
      collisionRadius = values.heroCollisionRadius;
      lookPoint = heroLookAhead(playerPos, velocity, values.heroLookAhead, values.runSpeed);

      // Indoors the hero lens narrows by as much as the ordinary one does.
      const indoorTrim = room.exterior ? 0 : values.fov - values.interiorFov;
      const targetFov = values.heroFov - indoorTrim + values.heroRunFovBoost * runBlend;
      const heroFov = smoothedRef.current && Math.abs(targetFov - camera.fov) > 0.015
        ? damp(camera.fov, targetFov, 5, dt) : targetFov;
      if (camera.fov !== heroFov) {
        camera.fov = heroFov;
        camera.updateProjectionMatrix();
      }
    }

    const responsiveBoom = responsiveCameraBoom({
      width: viewportSize.width,
      height: viewportSize.height,
      side,
      back,
    });
    side = responsiveBoom.side;
    back = responsiveBoom.back;

    const reach = Math.max(0.75, back * zoom);
    const close = 1 - THREE.MathUtils.smoothstep(reach, 0.95, 2.6);
    // Frame the road past the shoulder from behind, and centre the face as
    // the player orbits in front. Both offsets are in camera space.
    const behind = (1 + Math.cos(yaw - gameDebug.player.yaw)) / 2;
    const aspectScale = Math.min(1, viewportSize.width / Math.max(1, viewportSize.height));
    const shoulder = 0.27 * Math.sign(side) * aspectScale * close * behind;
    const anchor = [lookPoint[0], playerPos[1] + postureHeight, lookPoint[2]];
    const cameraPlayerPos = [
      playerPos[0],
      playerPos[1] + postureHeight,
      playerPos[2],
    ];
    anchor[0] += (playerPos[0] - lookPoint[0]) * close + Math.cos(yaw) * shoulder;
    anchor[1] += (0.12 * behind - 0.08) * close;
    anchor[2] += (playerPos[2] - lookPoint[2]) * close - Math.sin(yaw) * shoulder;

    // Carry close framing with the body during a reversal. Even a few frames
    // of ordinary follow lag can carry a portrait camera into the head.
    const previous = smoothedRef.current;
    if (close > 0 && previous?.playerX !== undefined) {
      const dx = (playerPos[0] - previous.playerX) * close;
      const dz = (playerPos[2] - previous.playerZ) * close;
      previous.eye[0] += dx;
      previous.eye[2] += dz;
      previous.look[0] += dx;
      previous.look[2] += dz;
    }
    // Young Darwin carries the eye and the aim on the same eased pivot.
    // Leading only the aim makes the doctor slew across the screen on turns.
    if (mode === 'hero' && smoothedRef.current && !leavingFocus) {
      const pivot = smoothedRef.current.look;
      anchor[0] = damp(pivot[0], anchor[0], positionDamping * 13 / 12, dt);
      anchor[1] = damp(pivot[1], anchor[1], yDamping, dt);
      anchor[2] = damp(pivot[2], anchor[2], positionDamping * 13 / 12, dt);
    }
    const eyeTarget = computeEyeTarget({
      playerPos: anchor,
      yaw, pitch,
      side: side * zoom,
      up: (up - ANCHOR_HEIGHT) * zoom,
      back: reach,
    });

    // Ground clamp before the occlusion ray, so steep upward pitches cannot
    // drag the eye beneath the floor or the terrain.
    const groundY = heightAt
      ? heightAt(eyeTarget[0], eyeTarget[2])
      : room.floor.position[1] + room.floor.size[1] / 2;
    const minEyeY = groundY + 0.22;
    if (eyeTarget[1] < minEyeY) eyeTarget[1] = minEyeY;

    let smoothed = smoothedRef.current;
    if (!smoothed) {
      smoothed = smoothedRef.current = {
        eye: leavingFocus ? camera.position.toArray() : [...eyeTarget],
        look: leavingFocus ? focusRef.current.target.toArray() : [...anchor],
        distance: null,
      };
    }
    smoothed.playerX = playerPos[0];
    smoothed.playerZ = playerPos[2];
    // Test the damped eye that this frame will display. Testing the ideal
    // boom first lets the eye swing through the jamb while catching up.
    smoothed.eye[0] = damp(smoothed.eye[0], eyeTarget[0], positionDamping, dt);
    smoothed.eye[1] = damp(smoothed.eye[1], eyeTarget[1], yDamping, dt);
    smoothed.eye[2] = damp(smoothed.eye[2], eyeTarget[2], positionDamping, dt);
    if (mode === 'hero' && !leavingFocus) {
      smoothed.look = anchor;
    } else {
      smoothed.look[0] = damp(smoothed.look[0], anchor[0], positionDamping * 1.4, dt);
      smoothed.look[1] = damp(smoothed.look[1], anchor[1], yDamping * 1.5, dt);
      smoothed.look[2] = damp(smoothed.look[2], anchor[2], positionDamping * 1.4, dt);
    }

    const dx = smoothed.eye[0] - cameraPlayerPos[0];
    const dy = smoothed.eye[1] - cameraPlayerPos[1];
    const dz = smoothed.eye[2] - cameraPlayerPos[2];
    const full = Math.hypot(dx, dy, dz);
    smoothed.distance = occlusionLimit(cameraPlayerPos, smoothed.eye, occlusionBoxes, {
      padding: values.collisionPadding, minDistance: values.minDistance, radius: collisionRadius,
      previous: smoothed.distance, pullIn: values.occlusionPullIn, returnRate: occlusionReturn, dt,
    });
    const scale = full > 0 ? smoothed.distance / full : 0;
    camera.position.set(cameraPlayerPos[0] + dx * scale, cameraPlayerPos[1] + dy * scale, cameraPlayerPos[2] + dz * scale);
    camera.lookAt(smoothed.look[0], smoothed.look[1], smoothed.look[2]);
    gameDebug.stats.cameraYaw = yaw;
    gameDebug.stats.cameraDistance = smoothed.distance;
  });

  return null;
}
