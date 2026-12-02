import * as THREE from 'three';

const scratchQuat = new THREE.Quaternion();
const scratchQuatB = new THREE.Quaternion();
const scratchQuatC = new THREE.Quaternion();
const scratchQuatD = new THREE.Quaternion();
const scratchVecA = new THREE.Vector3();
const scratchVecB = new THREE.Vector3();
const scratchVecC = new THREE.Vector3();
function worldPositionOf(bone, out) {
  bone.updateWorldMatrix(true, false);
  return out.setFromMatrixPosition(bone.matrixWorld);
}
// Swing `bone` so its child points at a world target, blended toward the
// clip's pose by `weight`. World-space vectors throughout: no assumptions
// about any bone's local axes, which is what made joint-angle offsets fail.
export function aimBoneToward(bone, child, targetWorld, weight) {
  const rest = scratchQuatB.copy(bone.quaternion);
  const origin = worldPositionOf(bone, scratchVecA);
  const current = worldPositionOf(child, scratchVecB).sub(origin);
  const desired = scratchVecC.copy(targetWorld).sub(origin);
  if (current.lengthSq() < 1e-7 || desired.lengthSq() < 1e-7) return;
  current.normalize();
  desired.normalize();
  const worldQuat = bone.getWorldQuaternion(scratchQuatC);
  const delta = scratchQuat.setFromUnitVectors(current, desired);
  const desiredWorld = delta.multiply(worldQuat);
  const parentWorld = bone.parent.getWorldQuaternion(scratchQuatC);
  // Keep the target separate: slerpQuaternions copies its first argument
  // before reading the target, so aliasing it would cancel the swing.
  const aimed = scratchQuatD.copy(parentWorld.invert().multiply(desiredWorld));
  bone.quaternion.slerpQuaternions(rest, aimed, weight);
  bone.updateWorldMatrix(true, false);
}

// Keep only leg/hip triangles. Arms and hands can share the same mesh as
// trousers, so testing the whole body would make a hand land on itself.
function lapSurfaces(root) {
  const surfaces = [];
  root.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const geometry = mesh.geometry;
    const joints = geometry.attributes.skinIndex, weights = geometry.attributes.skinWeight;
    if (!joints || !weights) return;
    const allowed = new Set(mesh.skeleton.bones.flatMap((bone, index) =>
      /^(hips|spine|leftupleg|rightupleg|leftleg|rightleg)$/.test(bone.name.toLowerCase().replace(/^mixamorig:?/, '')) ? [index] : []));
    if (!allowed.size) return;
    const legWeight = new Float32Array(joints.count);
    for (let i = 0; i < joints.count; i++) {
      for (let j = 0; j < 4; j++) if (allowed.has(joints.getComponent(i, j))) legWeight[i] += weights.getComponent(i, j);
    }
    const points = [], triangles = [], indices = new Map();
    const pointIndex = vertex => {
      if (!indices.has(vertex)) { indices.set(vertex, points.length); points.push({ vertex, world: new THREE.Vector3() }); }
      return indices.get(vertex);
    };
    const count = geometry.index?.count ?? joints.count;
    for (let i = 0; i < count; i += 3) {
      const a = geometry.index?.getX(i) ?? i, b = geometry.index?.getX(i + 1) ?? i + 1, c = geometry.index?.getX(i + 2) ?? i + 2;
      if (Math.min(legWeight[a], legWeight[b], legWeight[c]) < .6) continue;
      triangles.push([pointIndex(a), pointIndex(b), pointIndex(c)]);
    }
    if (triangles.length) surfaces.push({ mesh, points, triangles });
  });
  return surfaces;
}

function palmVertices(root, hand) {
  const points = [];
  root.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const joint = mesh.skeleton.bones.indexOf(hand);
    const indices = mesh.geometry.attributes.skinIndex, weights = mesh.geometry.attributes.skinWeight;
    if (joint < 0 || !indices || !weights) return;
    for (let vertex = 0; vertex < indices.count; vertex++) {
      let influence = 0;
      for (let i = 0; i < 4; i++) if (indices.getComponent(vertex, i) === joint) influence += weights.getComponent(vertex, i);
      if (influence > .6) points.push({ mesh, vertex });
    }
  });
  return points;
}

export function createRestingHands(root, bones) {
  const surfaces = lapSurfaces(root);
  const legs = {};
  root.traverse(bone => {
    const match = bone.isBone && bone.name.toLowerCase().replace(/^mixamorig:?/, '').match(/^(left|right)(upleg|leg)$/);
    if (match) legs[match[1] + match[2]] = bone;
  });
  const arms = ['left', 'right'].flatMap(side => {
    const upper = bones[`${side}Arm`], lower = bones[`${side}ForeArm`];
    // Some rigs carry only thumb and index fingers.
    const hand = bones[`${side}Hand`], middle = bones[`${side}Middle`] || bones[`${side}Index`];
    return upper && lower && hand && middle ? [{ upper, lower, hand, middle, hip: legs[`${side}upleg`], knee: legs[`${side}leg`],
      palm: palmVertices(root, hand), clearance: null,
      upperPose: new THREE.Quaternion(), lowerPose: new THREE.Quaternion(), handPose: new THREE.Quaternion() }] : [];
  });
  for (const arm of arms) {
    const side = arm.hand === bones.leftHand ? 'left' : 'right';
    arm.side = side;
    arm.fingers = {};
    root.traverse(bone => {
      const match = bone.isBone && bone.name.toLowerCase().replace(/^mixamorig:?/, '').match(/^(left|right)hand(thumb|index|middle|ring|pinky)([1-3])$/);
      if (match && match[1] === side) arm.fingers[match[2] + match[3]] = bone;
    });
  }
  const shoulder = new THREE.Vector3(), elbow = new THREE.Vector3(), wrist = new THREE.Vector3();
  const knuckle = new THREE.Vector3(), direction = new THREE.Vector3(), bend = new THREE.Vector3(), thigh = new THREE.Vector3();
  const target = new THREE.Vector3(), elbowTarget = new THREE.Vector3(), fingerTarget = new THREE.Vector3();
  const palmForward = new THREE.Vector3(), palmUp = new THREE.Vector3(), palmAcross = new THREE.Vector3(), palmPoint = new THREE.Vector3();
  const lapForward = new THREE.Vector3(), outward = new THREE.Vector3(), hips = new THREE.Vector3(), pole = new THREE.Vector3();
  const innerKnee = new THREE.Vector3(), otherKnee = new THREE.Vector3(), curlAxis = new THREE.Vector3();
  const handWorld = new THREE.Quaternion(), parentWorld = new THREE.Quaternion(), curl = new THREE.Quaternion();
  const boneQuat = new THREE.Quaternion();
  // Radians per joint, knuckle outward. Gentler than the standing curl in
  // relax-standing-posture.mjs, since these fingers lie on the thigh.
  const CURL = { index: [.2, .28, .14], middle: [.23, .3, .15], ring: [.27, .33, .16], pinky: [.31, .36, .17] };
  const rotateWorld = (bone, axis, angle) => {
    bone.getWorldQuaternion(boneQuat);
    curl.setFromAxisAngle(axis, angle).multiply(boneQuat);
    bone.quaternion.copy(bone.parent.getWorldQuaternion(parentWorld).invert().multiply(curl));
    bone.updateWorldMatrix(false, true);
  };
  const relaxFingers = (arm, amount) => {
    const f = arm.fingers;
    if (!f.middle1 || !f.index1 || !f.pinky1) return;
    arm.hand.getWorldPosition(wrist); f.middle1.getWorldPosition(knuckle);
    palmForward.copy(knuckle).sub(wrist).normalize();
    f.index1.getWorldPosition(palmPoint); f.pinky1.getWorldPosition(palmAcross);
    // Same palm frame as the standing correction, so the curl turns the same way.
    curlAxis.copy(palmForward).cross(palmUp.copy(palmForward).cross(palmPoint.sub(palmAcross)).normalize()
      .multiplyScalar(arm.side === 'left' ? 1 : -1)).normalize();
    // Close the clip's splayed fingers most of the way toward the middle one.
    if (f.middle2) {
      f.middle2.getWorldPosition(palmUp).sub(knuckle).normalize();
      for (const finger of ['index', 'ring', 'pinky']) {
        const base = f[finger + '1'], next = f[finger + '2'];
        if (!base || !next) continue;
        const length = base.getWorldPosition(palmPoint).distanceTo(next.getWorldPosition(palmAcross));
        aimBoneToward(base, next, palmPoint.addScaledVector(palmUp, length), .6 * amount);
      }
    }
    for (const [finger, angles] of Object.entries(CURL)) {
      for (let i = 1; i <= 3; i++) if (f[finger + i]) rotateWorld(f[finger + i], curlAxis, angles[i - 1] * amount);
    }
    for (const [i, angle] of [[2, .12], [3, .1]]) if (f['thumb' + i]) rotateWorld(f['thumb' + i], curlAxis, angle * amount);
  };
  let weight = 0;
  const visible = mesh => {
    for (let node = mesh; node; node = node.parent) if (!node.visible) return false;
    return true;
  };
  const heightAt = (point, ceiling, floor) => {
    let height = -Infinity;
    for (const { mesh, points, triangles } of surfaces) {
      if (!visible(mesh)) continue;
      for (const [ia, ib, ic] of triangles) {
        const a = points[ia].world, b = points[ib].world, c = points[ic].world;
        const det = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
        if (Math.abs(det) < 1e-10) continue;
        const u = ((b.z - c.z) * (point.x - c.x) + (c.x - b.x) * (point.z - c.z)) / det;
        const v = ((c.z - a.z) * (point.x - c.x) + (a.x - c.x) * (point.z - c.z)) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const y = u * a.y + v * b.y + (1 - u - v) * c.y;
        if (y <= ceiling && y >= floor) height = Math.max(height, y);
      }
    }
    return Number.isFinite(height) ? height : null;
  };
  return {
    update(dt, active) {
      weight += ((active ? 1 : 0) - weight) * (1 - Math.exp(-dt * 9));
      // A new gesture owns the arms immediately; fading the contact target
      // through its first frames would pull an examination hand into the lap.
      if (!active || weight < .001 || !arms.length || !surfaces.length) return;
      root.updateWorldMatrix(true, true);
      for (const { mesh, points } of surfaces) {
        if (!visible(mesh)) continue;
        for (const point of points) {
          mesh.getVertexPosition(point.vertex, point.world);
          point.world.applyMatrix4(mesh.matrixWorld);
        }
      }
      for (const arm of arms) {
        const { upper, lower, hand, middle } = arm;
        upper.getWorldPosition(shoulder); lower.getWorldPosition(elbow);
        hand.getWorldPosition(wrist); middle.getWorldPosition(knuckle);
        const handLength = wrist.distanceTo(knuckle);
        if (arm.clearance === null) {
          palmForward.copy(knuckle).sub(wrist).normalize();
          palmUp.set(0, 1, 0).addScaledVector(palmForward, -palmForward.y).normalize();
          palmAcross.crossVectors(palmForward, palmUp);
          let bottom = 0, found = false;
          for (const { mesh, vertex } of arm.palm) {
            if (!visible(mesh)) continue;
            mesh.getVertexPosition(vertex, palmPoint); mesh.localToWorld(palmPoint); palmPoint.sub(wrist);
            const along = palmPoint.dot(palmForward) / handLength;
            if (along < .2 || along > .8 || Math.abs(palmPoint.dot(palmAcross)) > handLength * .25) continue;
            bottom = Math.min(bottom, palmPoint.dot(palmUp)); found = true;
          }
          // Bone centres sit at different depths inside each exported hand.
          // Measure the palm pad instead of imposing one clearance on every body.
          arm.clearance = found ? THREE.MathUtils.clamp(-bottom * palmUp.y + .002, handLength * .04, handLength * .24) : handLength * .18;
        }
        const clearance = arm.clearance;
        target.copy(wrist);
        let pointed = false;
        // The clips rest the hands on the knees with the arms nearly straight,
        // which reads as bracing. A wrist over the middle of the thigh lets the
        // elbows hang. This also brings in hands that hang beside a wide skirt.
        if (arm.hip && arm.knee) {
          const other = arms.find(entry => entry !== arm);
          arm.hip.getWorldPosition(thigh); arm.knee.getWorldPosition(bend);
          lapForward.copy(bend).sub(thigh).setY(0).normalize();
          if (other?.hip && other.knee) {
            other.hip.getWorldPosition(hips).add(thigh).multiplyScalar(.5);
            outward.copy(thigh).sub(hips).setY(0);
            outward.addScaledVector(lapForward, -outward.dot(lapForward)).normalize();
            other.knee.getWorldPosition(otherKnee);
            innerKnee.copy(bend).lerp(otherKnee, .35);
            pointed = true;
          } else outward.set(0, 0, 0);
          target.copy(thigh).lerp(bend, .42).addScaledVector(outward, handLength * .12);
          target.y = wrist.y;
        }
        const surface = heightAt(target, wrist.y + handLength * 1.6, wrist.y - handLength * 2);
        if (surface === null) continue;
        target.y = surface + clearance;
        const a = shoulder.distanceTo(elbow), b = elbow.distanceTo(wrist);
        arm.upperPose.copy(upper.quaternion); arm.lowerPose.copy(lower.quaternion); arm.handPose.copy(hand.quaternion);
        hand.getWorldQuaternion(handWorld);
        for (let pass = 0; pass < 3; pass++) {
          direction.copy(target).sub(shoulder);
          const distance = THREE.MathUtils.clamp(direction.length(), Math.abs(a - b) + .001, a + b - .001);
          direction.normalize();
          target.copy(shoulder).addScaledVector(direction, distance);
          // Elbow hangs down and a little back and out, not where the clip
          // flared it to reach the knee.
          bend.copy(elbow).sub(shoulder).normalize().multiplyScalar(.35);
          pole.set(0, -1, 0).addScaledVector(lapForward, -.45).addScaledVector(outward, .3);
          bend.add(pole);
          bend.addScaledVector(direction, -bend.dot(direction));
          if (bend.lengthSq() < 1e-8) break;
          bend.normalize();
          const along = (a * a - b * b + distance * distance) / (2 * distance);
          elbowTarget.copy(shoulder).addScaledVector(direction, along)
            .addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)));
          aimBoneToward(upper, lower, elbowTarget, 1);
          aimBoneToward(lower, hand, target, 1);
          hand.quaternion.copy(hand.parent.getWorldQuaternion(parentWorld).invert().multiply(handWorld));
          hand.updateWorldMatrix(true, true);
          hand.getWorldPosition(wrist); middle.getWorldPosition(knuckle);
          // Fingers point along the thigh toward the inside of the knee.
          if (pointed) {
            direction.copy(innerKnee).sub(wrist).setY(0).normalize();
            const across = Math.hypot(knuckle.x - wrist.x, knuckle.z - wrist.z);
            knuckle.set(wrist.x + direction.x * across, knuckle.y, wrist.z + direction.z * across);
          }
          const middleSurface = heightAt(knuckle, wrist.y + handLength * .8, wrist.y - handLength * 2);
          if (middleSurface !== null) {
            // The knuckles ride a little higher so the curled fingertips,
            // not the knuckles, meet the cloth.
            fingerTarget.copy(knuckle);
            fingerTarget.y = THREE.MathUtils.clamp(middleSurface + clearance + handLength * .08,
              wrist.y - handLength * .55, wrist.y + handLength * .25);
            aimBoneToward(hand, middle, fingerTarget, 1);
          }
          // The lap can curve above the chord between wrist and knuckle.
          // Check the palm too before accepting the arm target.
          hand.getWorldPosition(wrist); middle.getWorldPosition(knuckle);
          fingerTarget.copy(wrist).lerp(knuckle, .6);
          const palmSurface = heightAt(fingerTarget, wrist.y + handLength * .8, wrist.y - handLength * 2);
          const lift = palmSurface === null ? 0 : palmSurface + clearance - fingerTarget.y;
          if (lift < .001) break;
          target.y += lift;
        }
        upper.quaternion.copy(arm.upperPose.slerp(upper.quaternion, weight));
        lower.quaternion.copy(arm.lowerPose.slerp(lower.quaternion, weight));
        hand.quaternion.copy(arm.handPose.slerp(hand.quaternion, weight));
        upper.updateWorldMatrix(true, true);
        relaxFingers(arm, weight);
      }
    },
  };
}
