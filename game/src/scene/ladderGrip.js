import { MathUtils, Vector3 } from 'three';
import { placeLimb } from './limbIK.js';

// The supporting hand keeps its target until the next rung. The other arm
// follows the captured reach and takes over as the body advances.
export function createLadderGrip(leftHand, rightHand) {
  const target = new Vector3();
  let step = null;
  return (traversal) => {
    if (!traversal || traversal.motion.item.type !== 'ladder') { step = null; return; }
    const ladder = traversal.motion.item;
    const phase = Math.max(0, (traversal.position[1] - ladder.low[1]) / ladder.rungSpacing);
    const index = Math.floor(phase);
    const left = index % 2 === 0;
    const hand = left ? leftHand : rightHand;
    if (!hand?.parent?.parent) return;
    if (index !== step) {
      step = index;
      hand.getWorldPosition(target);
      const rung = Math.round((target.y - ladder.rungBase) / ladder.rungSpacing);
      const [rungX, rungZ] = ladder.rungPosition;
      const sin = Math.sin(ladder.yaw);
      const cos = Math.cos(ladder.yaw);
      const side = (left ? -1 : 1) * (rung >= ladder.rungCount ? 0.34 : 0.21);
      target.x = rungX + side * cos + 0.045 * sin;
      target.z = rungZ - side * sin + 0.045 * cos;
      if (rung >= ladder.rungCount) {
        target.y = Math.min(target.y, ladder.top[1] + 0.82);
      } else {
        target.y = ladder.rungBase + Math.max(0, rung) * ladder.rungSpacing + 0.025;
      }
    }
    const weight = traversal.weight * MathUtils.smoothstep(Math.sin(Math.PI * (phase - index)), 0, 0.52);
    if (weight > 0.01) placeLimb(hand.parent.parent, hand.parent, hand, target, weight);
  };
}
