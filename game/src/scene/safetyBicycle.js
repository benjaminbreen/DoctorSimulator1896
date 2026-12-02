import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// A mid-1890s racing safety bicycle: diamond frame, 28-inch wood-rimmed
// pneumatic wheels, dropped bars, fixed wheel, no brake or mudguards.
// Draft period details — Ben to verify before they are relied on.
// Local frame: +z forward, y up from the ground, drive side at -x.

const WHEEL_RADIUS = 0.353;
const TIRE_RADIUS = 0.018;
const REAR_Z = -0.54;
const FRONT_Z = 0.52;
const CRANK_LENGTH = 0.165;
// Front chainwheel teeth over rear sprocket teeth.
const GEAR_RATIO = 2.4;
const PEDAL_X = 0.115;
const SPROCKET_RADIUS = 0.04;

// Frame joints as [y, z] on the centre plane.
const BOTTOM_BRACKET = [0.285, -0.11];
const SEAT_TOP = [0.83, -0.3];
const FORK_CROWN = [0.73, 0.345];
const HEAD_TOP = [0.868, 0.295];
const SADDLE = [0.95, -0.335];
const BAR_CENTRE = [0.925, 0.33];

const point = ([y, z], x = 0) => new THREE.Vector3(x, y, z);
const UP = new THREE.Vector3(0, 1, 0);

function tube(from, to, radius, sides = 8) {
  const length = from.distanceTo(to);
  const geometry = new THREE.CylinderGeometry(radius, radius, length, sides, 1, true);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, to.clone().sub(from).normalize()));
  geometry.translate(...from.clone().lerp(to, 0.5).toArray());
  return geometry;
}

function bent(points, radius, segments = 24, sides = 8) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), segments, radius, sides, false);
}

// A disc or drum lying across the bike, on the x axis.
function drum(radius, width, at, sides = 16) {
  const geometry = new THREE.CylinderGeometry(radius, radius, width, sides);
  geometry.rotateZ(Math.PI / 2);
  geometry.translate(...at.toArray());
  return geometry;
}

function ring(radius, thickness, at, segments = 40) {
  const geometry = new THREE.TorusGeometry(radius, thickness, 8, segments);
  geometry.rotateY(Math.PI / 2);
  geometry.translate(...at.toArray());
  return geometry;
}

function buildWheel(materials) {
  const wheel = new THREE.Group();
  const origin = new THREE.Vector3();
  const rimRadius = WHEEL_RADIUS - TIRE_RADIUS * 2 - 0.006;
  const tire = ring(WHEEL_RADIUS - TIRE_RADIUS, TIRE_RADIUS, origin, 48);
  const rim = ring(rimRadius, 0.011, origin, 48);
  // Tangent lacing: neighbours leave the hub flange in opposite directions.
  const spokes = [];
  const count = 32;
  for (let index = 0; index < count; index += 1) {
    const side = index % 2 ? 1 : -1;
    const lean = (index >> 1) % 2 ? 1 : -1;
    const atRim = (index / count) * Math.PI * 2;
    const atHub = atRim + lean * 1.15;
    spokes.push(tube(
      new THREE.Vector3(side * 0.028, Math.cos(atHub) * 0.024, Math.sin(atHub) * 0.024),
      new THREE.Vector3(0, Math.cos(atRim) * (rimRadius - 0.008), Math.sin(atRim) * (rimRadius - 0.008)),
      0.0022, 4,
    ));
  }
  const hub = mergeGeometries([
    drum(0.016, 0.07, origin, 10),
    drum(0.027, 0.004, new THREE.Vector3(0.028, 0, 0), 14),
    drum(0.027, 0.004, new THREE.Vector3(-0.028, 0, 0), 14),
    ...spokes,
  ]);
  wheel.add(new THREE.Mesh(tire, materials.tire), new THREE.Mesh(rim, materials.wood));
  const wires = new THREE.Mesh(hub, materials.nickel);
  wheel.add(wires);
  // Real spokes strobe at racing speed, so a faint disc takes over from them.
  const blurGeometry = new THREE.RingGeometry(0.03, rimRadius - 0.008, 40);
  blurGeometry.rotateY(Math.PI / 2);
  const blur = new THREE.Mesh(blurGeometry, materials.blur);
  blur.castShadow = false;
  blur.visible = false;
  wheel.add(blur);
  return { wheel, blur };
}

// One side of a dropped bar. It sweeps well back, so the grips end behind
// the head tube where a crouched rider can reach them.
function barSide(side) {
  const [y, z] = BAR_CENTRE;
  return [
    new THREE.Vector3(0, y, z),
    new THREE.Vector3(side * 0.11, y, z),
    new THREE.Vector3(side * 0.185, y - 0.01, z + 0.03),
    new THREE.Vector3(side * 0.215, y - 0.06, z + 0.02),
    new THREE.Vector3(side * 0.218, y - 0.115, z - 0.05),
    new THREE.Vector3(side * 0.218, y - 0.125, z - 0.17),
  ];
}

export function buildSafetyBicycle({ frameColor = '#8d241c' } = {}) {
  const materials = {
    frame: new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.32, metalness: 0.1 }),
    nickel: new THREE.MeshStandardMaterial({ color: '#c9cdcf', roughness: 0.28, metalness: 0.85 }),
    wood: new THREE.MeshStandardMaterial({ color: '#c79f62', roughness: 0.55, metalness: 0 }),
    tire: new THREE.MeshStandardMaterial({ color: '#d9d2c1', roughness: 0.85, metalness: 0 }),
    leather: new THREE.MeshStandardMaterial({ color: '#4a2b18', roughness: 0.6, metalness: 0 }),
    cork: new THREE.MeshStandardMaterial({ color: '#b08a5a', roughness: 0.8, metalness: 0 }),
    dark: new THREE.MeshStandardMaterial({ color: '#1c1a18', roughness: 0.5, metalness: 0.4 }),
    blur: new THREE.MeshBasicMaterial({
      color: '#d5d8da', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
    }),
  };
  const group = new THREE.Group();
  group.name = 'safety-bicycle';
  const add = (parent, geometry, material) => {
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  };

  const bottomBracket = point(BOTTOM_BRACKET);
  const seatTop = point(SEAT_TOP);
  const crown = point(FORK_CROWN);
  const headTop = point(HEAD_TOP);
  const steerAxis = headTop.clone().sub(crown).normalize();
  const headLow = crown.clone().addScaledVector(steerAxis, 0.02);
  const headHigh = headTop.clone().addScaledVector(steerAxis, -0.015);
  const rearAxle = new THREE.Vector3(0, WHEEL_RADIUS, REAR_Z);
  const frontAxle = new THREE.Vector3(0, WHEEL_RADIUS, FRONT_Z);
  const saddle = point(SADDLE);

  // Frame: main triangle, then the paired stays either side of the rear wheel.
  const stays = [];
  for (const side of [-1, 1]) {
    const axle = rearAxle.clone().setX(side * 0.05);
    stays.push(
      tube(bottomBracket.clone().setX(side * 0.03), axle, 0.0075),
      tube(seatTop.clone().setX(side * 0.014), axle, 0.007),
    );
  }
  add(group, mergeGeometries([
    tube(bottomBracket, seatTop, 0.0135, 10),
    tube(seatTop, headHigh, 0.0127, 10),
    tube(bottomBracket, headLow.clone().addScaledVector(steerAxis, 0.02), 0.0135, 10),
    tube(crown.clone().addScaledVector(steerAxis, 0.012), headTop, 0.017, 12),
    drum(0.022, 0.07, bottomBracket, 12),
    ...stays,
  ]), materials.frame);

  // Saddle: a narrow leather racing seat on a short post.
  add(group, tube(seatTop, saddle.clone().add(new THREE.Vector3(0, -0.02, 0.01)), 0.009), materials.nickel);
  const seat = new THREE.SphereGeometry(1, 14, 10);
  seat.scale(0.062, 0.022, 0.13);
  // Narrow the nose.
  const seatPosition = seat.attributes.position;
  for (let index = 0; index < seatPosition.count; index += 1) {
    const z = seatPosition.getZ(index) / 0.13;
    seatPosition.setX(index, seatPosition.getX(index) * (1 - 0.6 * THREE.MathUtils.smoothstep(z, -0.2, 1)));
  }
  seat.computeVertexNormals();
  seat.translate(saddle.x, saddle.y, saddle.z + 0.03);
  add(group, seat, materials.leather);

  // Rear wheel and drive.
  const rear = buildWheel(materials);
  rear.wheel.position.copy(rearAxle);
  group.add(rear.wheel);
  add(rear.wheel, drum(SPROCKET_RADIUS, 0.004, new THREE.Vector3(-0.04, 0, 0), 14), materials.nickel);

  const cranks = new THREE.Group();
  cranks.position.copy(bottomBracket);
  group.add(cranks);
  const chainwheel = SPROCKET_RADIUS * GEAR_RATIO;
  const crankParts = [
    drum(0.008, 0.2, new THREE.Vector3(), 8),
    ring(chainwheel, 0.004, new THREE.Vector3(-0.04, 0, 0), 32),
  ];
  // Five arms holding the chainwheel.
  for (let index = 0; index < 5; index += 1) {
    const angle = (index / 5) * Math.PI * 2;
    crankParts.push(tube(
      new THREE.Vector3(-0.04, 0, 0),
      new THREE.Vector3(-0.04, Math.cos(angle) * chainwheel, Math.sin(angle) * chainwheel),
      0.004, 5,
    ));
  }
  const pedals = [];
  for (const side of [-1, 1]) {
    // The drive-side crank points up when the other points down.
    const end = new THREE.Vector3(side * 0.085, -side * CRANK_LENGTH, 0);
    crankParts.push(
      tube(new THREE.Vector3(side * 0.085, 0, 0), end, 0.008, 6),
      tube(end, end.clone().setX(side * (PEDAL_X + 0.045)), 0.005, 6),
    );
    const pedal = new THREE.Group();
    pedal.position.set(side * PEDAL_X, -side * CRANK_LENGTH, 0);
    add(pedal, new THREE.BoxGeometry(0.085, 0.018, 0.075), materials.dark);
    cranks.add(pedal);
    pedals.push(pedal);
  }
  add(cranks, mergeGeometries(crankParts), materials.nickel);
  // Chain: two straight runs, tangent to the chainwheel and the sprocket.
  add(group, mergeGeometries([1, -1].map((run) => tube(
    bottomBracket.clone().add(new THREE.Vector3(-0.04, run * chainwheel, 0)),
    rearAxle.clone().add(new THREE.Vector3(-0.04, run * SPROCKET_RADIUS, 0)),
    0.0045, 5,
  ))), materials.dark);

  // Everything that turns with the bars hangs off a pivot on the steering axis.
  const steer = new THREE.Group();
  const tilt = Math.atan2(-steerAxis.z, steerAxis.y);
  steer.position.copy(crown);
  steer.rotation.x = -tilt;
  const steered = new THREE.Group();
  steered.rotation.x = tilt;
  steered.position.copy(crown).negate().applyAxisAngle(new THREE.Vector3(1, 0, 0), tilt);
  steer.add(steered);
  group.add(steer);

  const forkParts = [drum(0.012, 0.11, crown, 8)];
  for (const side of [-1, 1]) {
    forkParts.push(bent([
      crown.clone().setX(side * 0.047),
      crown.clone().lerp(frontAxle, 0.45).add(new THREE.Vector3(side * 0.047, 0.012, -0.03)),
      crown.clone().lerp(frontAxle, 0.78).add(new THREE.Vector3(side * 0.047, 0.004, -0.026)),
      frontAxle.clone().setX(side * 0.047),
    ], 0.009, 16, 6));
  }
  add(steered, mergeGeometries(forkParts), materials.frame);
  const front = buildWheel(materials);
  front.wheel.position.copy(frontAxle);
  steered.add(front.wheel);

  const barCentre = point(BAR_CENTRE);
  const stemTop = headTop.clone().addScaledVector(steerAxis, 0.045);
  add(steered, mergeGeometries([
    tube(headTop, stemTop, 0.011, 8),
    tube(stemTop, barCentre, 0.011, 8),
    ...[-1, 1].map((side) => bent(barSide(side).slice(0, 5), 0.0105, 28, 8)),
  ]), materials.nickel);
  const grips = [];
  for (const side of [-1, 1]) {
    const [from, to] = barSide(side).slice(4);
    add(steered, tube(from, to, 0.016, 10), materials.cork);
    const grip = new THREE.Object3D();
    grip.position.copy(from).lerp(to, 0.55);
    steered.add(grip);
    grips.push(grip);
  }

  const seatAnchor = new THREE.Object3D();
  seatAnchor.position.set(0, saddle.y + 0.022, saddle.z);
  group.add(seatAnchor);

  group.traverse((node) => {
    if (!node.isMesh || node.material === materials.blur) return;
    node.castShadow = true;
    node.receiveShadow = true;
  });

  let crankAngle = 0;
  return {
    group,
    // Index 0 is the drive side (the rider's right), index 1 his left.
    pedals,
    grips,
    seatAnchor,
    get crankAngle() { return crankAngle; },
    // distance: metres travelled. speed: m/s, for the spoke blur.
    // steer: radians, positive turns the wheel to the left.
    update(distance, speed = 0, steerAngle = 0) {
      const wheelAngle = distance / WHEEL_RADIUS;
      rear.wheel.rotation.x = wheelAngle;
      front.wheel.rotation.x = wheelAngle;
      crankAngle = wheelAngle / GEAR_RATIO;
      cranks.rotation.x = crankAngle;
      for (const pedal of pedals) pedal.rotation.x = -crankAngle;
      steer.rotation.y = steerAngle;
      const blurred = THREE.MathUtils.smoothstep(Math.abs(speed), 2, 5);
      materials.blur.opacity = blurred * 0.22;
      rear.blur.visible = blurred > 0;
      front.blur.visible = blurred > 0;
    },
    dispose() {
      group.traverse((node) => node.geometry?.dispose());
      for (const material of Object.values(materials)) material.dispose();
    },
  };
}
