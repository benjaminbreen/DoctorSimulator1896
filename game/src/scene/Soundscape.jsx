import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';
import { updateAmbience, stopAmbience } from '../audio/ambience.js';
import { terrainHeight } from '../world/terrain.js';
import { isConsultationMode, isGamePaused, isZoneLoading } from '../input/uiMode.js';
import { gameDebug } from '../debug.js';

// Feeds the ambient soundscape one snapshot of the world per frame. The
// listener is the camera: in third person that puts the player's own steps a
// little ahead and below, which is how they are heard in such games.
export default function Soundscape({ zoneId, zone, room, runtime }) {
  const { camera } = useThree();
  const forward = useMemo(() => new Vector3(), []);
  const up = useMemo(() => new Vector3(), []);
  const world = useRef({ listener: {}, player: {} }).current;
  const trees = useMemo(() => (zone?.extraItems ?? [])
    .filter((item) => item.kind === 'tree')
    .map((item) => ({
      x: item.position[0], z: item.position[2],
      y: terrainHeight(item.position[0], item.position[2]), h: item.tree?.height ?? 8,
    })), [zone]);

  useEffect(() => () => stopAmbience(), []);

  useFrame((_, delta) => {
    camera.getWorldDirection(forward);
    up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const p = gameDebug.player;
    world.zone = zoneId;
    world.outdoor = Boolean(room?.exterior);
    world.room = room;
    world.trees = trees;
    world.hour = runtime.values.timeOfDay;
    world.dt = Math.min(delta, 0.1);
    world.paused = isGamePaused();
    world.loading = isZoneLoading();
    world.consultation = isConsultationMode();
    Object.assign(world.listener, {
      x: camera.position.x, y: camera.position.y, z: camera.position.z,
      fx: forward.x, fy: forward.y, fz: forward.z, ux: up.x, uy: up.y, uz: up.z,
    });
    Object.assign(world.player, {
      x: p.position[0], y: p.position[1] - 0.9, z: p.position[2],
      vx: p.velocity[0], vy: p.velocity[1], vz: p.velocity[2],
      grounded: p.grounded, running: p.running, gaitPhase: p.gaitPhase ?? null,
    });
    gameDebug.soundWorld = world;
    if (!gameDebug.soundscapeHold) updateAmbience(world);
  });
  return null;
}
