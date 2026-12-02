import { MathUtils, Quaternion, Vector3 } from 'three';

const root = new Vector3();
const joint = new Vector3();
const tip = new Vector3();
const direction = new Vector3();
const bend = new Vector3();
const goal = new Vector3();
const jointGoal = new Vector3();
const from = new Vector3();
const to = new Vector3();
const parentRotation = new Quaternion();
const turn = new Quaternion();
const endRotation = new Quaternion();

function aimJoint(joint, fromDirection, toDirection) {
  joint.parent.getWorldQuaternion(parentRotation).invert();
  fromDirection.applyQuaternion(parentRotation).normalize();
  toDirection.applyQuaternion(parentRotation).normalize();
  joint.quaternion.premultiply(turn.setFromUnitVectors(fromDirection, toDirection));
  joint.updateWorldMatrix(false, true);
}

export function placeLimb(upper, lower, end, target, weight, rotation = null) {
  upper.getWorldPosition(root);
  lower.getWorldPosition(joint);
  end.getWorldPosition(tip);
  end.getWorldQuaternion(endRotation);
  if (rotation) endRotation.slerp(rotation, weight);
  const upperLength = root.distanceTo(joint);
  const lowerLength = joint.distanceTo(tip);
  goal.copy(tip).lerp(target, weight);
  direction.copy(goal).sub(root);
  const distance = MathUtils.clamp(direction.length(), Math.abs(upperLength - lowerLength) + 0.01, upperLength + lowerLength - 0.01);
  direction.normalize();
  goal.copy(root).addScaledVector(direction, distance);
  const along = (upperLength ** 2 - lowerLength ** 2 + distance ** 2) / (2 * distance);
  bend.copy(joint).sub(root);
  bend.addScaledVector(direction, -bend.dot(direction)).normalize();
  jointGoal.copy(root).addScaledVector(direction, along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2)));
  aimJoint(upper, from.copy(joint).sub(root), to.copy(jointGoal).sub(root));
  lower.getWorldPosition(joint);
  end.getWorldPosition(tip);
  aimJoint(lower, from.copy(tip).sub(joint), to.copy(goal).sub(joint));
  lower.getWorldQuaternion(parentRotation).invert();
  end.quaternion.copy(parentRotation.multiply(endRotation));
}
