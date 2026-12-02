import * as THREE from 'three';
import { findMixamoBone } from './walkingStick.js';

// Seats a Mixamo-rigged figure on a safetyBicycle and keeps him there: a
// racing crouch, hands on the dropped grips, feet following the pedals.
// Every frame starts again from the first frame of the figure's standing
// clip, so the aimed bones cannot drift. The clip is needed because these
// rigs do not stand upright in their bind pose.

// Radians of forward lean, hips first, then each of three spine joints.
const HIP_LEAN = 0.85;
const SPINE_CURL = 0.25;
// Neck and head tip back so he looks up the path, not at his front wheel.
const NECK_LIFT = 0.5;
const HEAD_LIFT = 0.7;
// Each shoulder rolls forward to lengthen the reach to the bars.
const SHOULDER_REACH = 0.35;
// Hip joints above the saddle top, and how far back he sits on it.
const SEAT_RISE = 0.07;
const SEAT_BACK = 0.03;
const ANKLE_RISE = 0.14;
const ANKLE_BACK = 0.15;

const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const worldPosition = (node, target = new THREE.Vector3()) => node.getWorldPosition(target);

function rotateWorld(bone, rotation) {
  bone.parent.getWorldQuaternion(q2);
  bone.quaternion.premultiply(q1.copy(q2).invert().multiply(rotation).multiply(q2));
  bone.updateWorldMatrix(false, true);
}

// Turns a bone by the shortest rotation that points its child along direction.
function aim(bone, child, direction) {
  const current = worldPosition(child, v1).sub(worldPosition(bone, v2)).normalize();
  rotateWorld(bone, new THREE.Quaternion().setFromUnitVectors(current, direction.clone().normalize()));
}

// Two-bone reach: the end joint goes to target, the middle joint bends toward pole.
export function reach(upper, lower, end, target, pole) {
  const root = worldPosition(upper);
  const first = root.distanceTo(worldPosition(lower));
  const second = worldPosition(lower).distanceTo(worldPosition(end));
  const toTarget = target.clone().sub(root);
  const span = THREE.MathUtils.clamp(toTarget.length(), Math.abs(first - second) + 0.001, (first + second) * 0.998);
  const direction = toTarget.normalize();
  const cos = (first * first + span * span - second * second) / (2 * first * span);
  const side = pole.clone().addScaledVector(direction, -pole.dot(direction)).normalize();
  const middle = root.clone()
    .addScaledVector(direction, first * cos)
    .addScaledVector(side, first * Math.sqrt(Math.max(0, 1 - cos * cos)));
  aim(upper, lower, middle.clone().sub(root));
  aim(lower, end, root.clone().addScaledVector(direction, span).sub(worldPosition(lower)));
}

export function createWheelman(figure, bike, standingClip) {
  const bone = (name) => findMixamoBone(figure, name);
  const hips = bone('Hips');
  const spine = [bone('Spine'), bone('Spine1'), bone('Spine2')];
  const neck = bone('Neck');
  const head = bone('Head');
  // Index 0 is his right (the drive side), index 1 his left, as bike.pedals.
  const limbs = ['Right', 'Left'].map((side) => ({
    sign: side === 'Left' ? 1 : -1,
    thigh: bone(`${side}UpLeg`),
    shin: bone(`${side}Leg`),
    foot: bone(`${side}Foot`),
    toe: bone(`${side}ToeBase`),
    shoulder: bone(`${side}Shoulder`),
    arm: bone(`${side}Arm`),
    forearm: bone(`${side}ForeArm`),
    hand: bone(`${side}Hand`),
    knuckle: bone(`${side}HandMiddle1`),
    fingers: [],
  }));
  figure.traverse((node) => {
    if (!node.isBone) return;
    const match = /(Left|Right)Hand(Index|Middle|Ring|Pinky)[123]$/.exec(node.name);
    if (match) limbs[match[1] === 'Left' ? 1 : 0].fingers.push(node);
  });
  const mixer = new THREE.AnimationMixer(figure);
  mixer.clipAction(standingClip).play();
  mixer.update(0);
  const rest = [];
  figure.traverse((node) => {
    if (node.isBone) rest.push([node, node.position.clone(), node.quaternion.clone()]);
  });
  // After the capture: stopping a mixer puts the bind pose back.
  mixer.stopAllAction();
  mixer.uncacheRoot(figure);

  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const lean = new THREE.Quaternion();

  return {
    // Call after bike.update, with the bike already placed for this frame.
    update() {
      for (const [node, position, quaternion] of rest) {
        node.position.copy(position);
        node.quaternion.copy(quaternion);
      }
      bike.group.updateWorldMatrix(true, true);
      bike.group.matrixWorld.extractBasis(right, up, forward);
      right.normalize();
      up.normalize();
      forward.normalize();
      const pitch = (node, angle) => rotateWorld(node, lean.setFromAxisAngle(right, angle));

      pitch(hips, HIP_LEAN);
      for (const joint of spine) pitch(joint, SPINE_CURL);
      pitch(neck, -NECK_LIFT);
      pitch(head, -HEAD_LIFT);

      // Sit: move the hips so the midpoint of the hip joints is over the saddle.
      const seat = worldPosition(bike.seatAnchor)
        .addScaledVector(up, SEAT_RISE)
        .addScaledVector(forward, -SEAT_BACK);
      const joints = worldPosition(limbs[0].thigh).add(worldPosition(limbs[1].thigh)).multiplyScalar(0.5);
      const moved = worldPosition(hips).add(seat).sub(joints);
      hips.position.copy(hips.parent.worldToLocal(moved));
      hips.updateWorldMatrix(false, true);

      limbs.forEach((limb, index) => {
        const out = right.clone().multiplyScalar(limb.sign);
        const pedal = worldPosition(bike.pedals[index]);
        const ankle = pedal.clone().addScaledVector(up, ANKLE_RISE).addScaledVector(forward, -ANKLE_BACK);
        reach(limb.thigh, limb.shin, limb.foot, ankle, forward.clone().addScaledVector(out, 0.1));
        // Ball of the foot on the pedal.
        aim(limb.foot, limb.toe, pedal.addScaledVector(up, 0.022).sub(worldPosition(limb.foot)));

        rotateWorld(limb.shoulder, lean.setFromAxisAngle(up, -limb.sign * SHOULDER_REACH));
        const grip = worldPosition(bike.grips[index]);
        const wrist = grip.clone()
          .addScaledVector(up, 0.035)
          .addScaledVector(forward, -0.075)
          .addScaledVector(out, 0.01);
        reach(limb.arm, limb.forearm, limb.hand, wrist,
          out.clone().multiplyScalar(0.8).addScaledVector(up, -0.5).addScaledVector(forward, -0.4));
        if (limb.knuckle) {
          aim(limb.hand, limb.knuckle, grip.clone().addScaledVector(forward, 0.02).addScaledVector(up, 0.012).sub(worldPosition(limb.hand)));
        }
        // Fingers wrap down and under the grip.
        const curl = new THREE.Quaternion().setFromAxisAngle(out, 0.75);
        for (const finger of limb.fingers) rotateWorld(finger, curl);
      });
    },
  };
}
