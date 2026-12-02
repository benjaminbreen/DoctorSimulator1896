import { MathUtils, Quaternion, Vector3 } from 'three';
import { placeLimb } from './limbIK.js';

// The capsule brakes immediately. The leg that was in swing finishes first,
// then the supporting foot can close the stance if it landed wide.
export function createWalkStop(leftFoot, rightFoot) {
  const feet = [leftFoot, rightFoot].filter(foot => foot?.parent?.parent).map(foot => ({
    foot, shin: foot.parent, thigh: foot.parent.parent,
    start: new Vector3(), rotation: new Quaternion(), authored: new Quaternion(),
    shinPose: new Quaternion(), thighPose: new Quaternion(),
  }));
  const target = new Vector3();
  const origin = new Vector3();
  let elapsed = 0, support = 0, weight = 0, applied = false;
  return {
    start(phase, position) {
      if (feet.length !== 2) return;
      origin.fromArray(position);
      for (const leg of feet) {
        leg.foot.getWorldPosition(leg.start);
        leg.foot.getWorldQuaternion(leg.rotation);
      }
      const heightDifference = feet[0].start.y - feet[1].start.y;
      support = Math.abs(heightDifference) > 0.025 ? Number(heightDifference > 0)
        : Number(phase < 0.30 || phase > 0.79);
      elapsed = 0;
      weight = 1;
    },
    restore() {
      if (!applied) return;
      for (const leg of feet) {
        leg.thigh.quaternion.copy(leg.thighPose);
        leg.shin.quaternion.copy(leg.shinPose);
        leg.foot.quaternion.copy(leg.authored);
      }
      applied = false;
    },
    cancel() { weight = 0; },
    update(dt, moving, position) {
      if (!weight) return;
      if (target.fromArray(position).distanceToSquared(origin) > 0.64) { weight = 0; return; }
      if (moving) weight = Math.max(0, weight - dt / 0.075);
      elapsed += dt;
      if (elapsed >= 0.42 || !weight) { weight = 0; return; }
      for (const [index, leg] of feet.entries()) {
        leg.thighPose.copy(leg.thigh.quaternion);
        leg.shinPose.copy(leg.shin.quaternion);
        leg.authored.copy(leg.foot.quaternion);
        const progress = index === support
          ? MathUtils.smoothstep(elapsed, 0.20, 0.42)
          : MathUtils.smoothstep(elapsed, 0, 0.22);
        if (progress === 1) continue;
        leg.foot.getWorldPosition(target);
        const reach = Math.hypot(target.x - leg.start.x, target.z - leg.start.z);
        target.lerp(leg.start, 1 - progress);
        target.y += Math.min(0.052, reach * 0.22) * Math.sin(Math.PI * progress);
        const rotation = index === support && progress === 0 ? leg.rotation : null;
        placeLimb(leg.thigh, leg.shin, leg.foot, target, weight, rotation);
      }
      applied = true;
    },
  };
}
