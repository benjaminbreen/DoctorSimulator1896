// Expanded neurasthenia: as the nerves give way the world stops looking real.
// The sky goes out to black, distant buildings and some nearer ones drop away
// to a pale bare backdrop, the street's lights go low, and a follow spot
// picks out the physician. One full-screen pass
// that rebuilds world positions from depth, so no scene object changes.
import { Matrix4, Uniform, Vector3 } from 'three';
import { Effect, EffectAttribute } from 'postprocessing';
import { gameDebug } from '../debug.js';
import { getPlayer } from '../world/player.js';
import { playSfx } from '../audio/sound.js';

// The effect is absent below MOUNT, and complete from FULL upward. The crisis
// threshold is 90 (world/player.js), so the last of the world drains away just
// as the crisis card arrives.
const MOUNT_NERVES = 80;
const START_NERVES = 82;
const FULL_NERVES = 92;

const smooth = (value) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};

// 0 to 1: how far the world should be drained right now.
export function stageSetTarget(values, nerves = getPlayer().neurasthenia) {
  const fromNerves = values.expandedNeurasthenia
    ? smooth((nerves - START_NERVES) / (FULL_NERVES - START_NERVES)) : 0;
  return Math.max(fromNerves, values.stageSetPreview);
}

export function stageSetMounted(values, nerves = getPlayer().neurasthenia) {
  return values.stageSetPreview > 0 || (values.expandedNeurasthenia && nerves > MOUNT_NERVES);
}

const FRAGMENT = /* glsl */ `
uniform mat4 stageInvProjection;
uniform mat4 stageInvView;
uniform vec3 stageCamera;
uniform vec3 stageLamp;
uniform vec3 stageTarget;
uniform float stageFloor;
uniform float stageCeiling;
uniform float stageDrain;
uniform float stageSpot;
uniform float stageTime;

const float TAN_HALF = 0.07;

// The backdrop is the brightest thing left: a pale, even glow with nothing
// behind it. The set in front keeps its own colours, turned low.
const vec3 BACKDROP_HIGH = vec3(0.7, 0.76, 0.86);
const vec3 BACKDROP_LOW = vec3(0.34, 0.38, 0.5);
const vec3 BACKLIGHT = vec3(0.5, 0.6, 0.85);
const vec3 GOLD = vec3(1.0, 0.82, 0.52);

float stageHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

// 0 outside the beam, 1 inside. Per channel, so the edge carries the colour
// fringe of a real follow spot's lens.
vec3 stageBeam(vec3 point) {
  vec3 axis = normalize(stageTarget - stageLamp);
  vec3 offset = point - stageLamp;
  float along = dot(offset, axis);
  float radial = length(offset - axis * along);
  float edge = radial / max(along * TAN_HALF, 1e-3);
  vec3 inside = 1.0 - smoothstep(vec3(0.8, 0.84, 0.89), vec3(0.99, 1.0, 1.04), vec3(edge));
  // Indoors the lamp hangs above the ceiling, which must not catch the beam.
  return inside * step(0.0, along) * step(point.y, stageCeiling);
}

// One row of the backdrop's roofline, as the tangent of its height above the
// horizon: wide blocks, narrower ones on top, and a few chimneys.
float stageRoofline(float turn, float seed) {
  float wide = stageHash(vec2(floor(turn * 13.0), seed));
  float narrow = stageHash(vec2(floor(turn * 47.0), seed + 3.0));
  float chimney = step(0.9, stageHash(vec2(floor(turn * 190.0), seed + 5.0)));
  return 0.04 + 0.06 * wide + 0.022 * step(0.6, narrow) * narrow + 0.007 * chimney;
}

// What stands behind the scenery: two flat rows of pale rooftops, the nearer
// one lower and greyer, and above them no sky. Nothing at all.
vec3 stageBackdrop(vec3 dir) {
  float turn = atan(dir.z, dir.x);
  float height = dir.y / max(length(dir.xz), 1e-4);
  float back = stageRoofline(turn, 1.0) * 1.2;
  float front = stageRoofline(turn + 0.7, 9.0) * 0.8;
  vec3 paint = vec3(0.0);
  if (height < back) paint = mix(BACKDROP_HIGH * 0.92, BACKDROP_HIGH, smoothstep(0.0, back, height));
  if (height < front) {
    paint = mix(BACKDROP_LOW * 0.8, BACKDROP_LOW, smoothstep(0.0, front, height));
    // A few small lamps left burning far off.
    vec2 pane = vec2(turn * 140.0, height * 160.0);
    vec2 inPane = abs(fract(pane) - 0.5);
    float lamp = step(0.97, stageHash(floor(pane))) * step(inPane.x, 0.14) * step(inPane.y, 0.2);
    paint = mix(paint, vec3(1.0, 0.72, 0.4), lamp * 0.85);
  }
  return paint;
}

// A drifting layer of dust that catches the light.
float stageMotes(vec2 uv, float scale, float speed) {
  vec2 p = uv * scale + vec2(stageTime * speed * 0.6, -stageTime * speed);
  vec2 cell = floor(p);
  vec2 spot = vec2(stageHash(cell), stageHash(cell + 7.3)) * 0.7 + 0.15;
  float twinkle = 0.5 + 0.5 * sin(stageTime * (1.5 + 3.0 * stageHash(cell + 3.1)) + 40.0 * stageHash(cell + 1.7));
  float show = step(0.72, stageHash(cell + 11.9));
  return show * twinkle * (1.0 - smoothstep(0.0, 0.06, length(fract(p) - spot)));
}

vec3 stageWorld(vec2 uv, float depth) {
  vec4 viewPoint = stageInvProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  return (stageInvView * (viewPoint / viewPoint.w)).xyz;
}

// The step to a neighbouring pixel's surface point, taken on whichever side
// lies at the more similar depth, so an object's outline does not bend it.
vec3 stageStep(vec2 uv, float depth, vec3 world, vec2 offset) {
  float ahead = readDepth(uv + offset);
  float behind = readDepth(uv - offset);
  return abs(ahead - depth) < abs(behind - depth)
    ? stageWorld(uv + offset, ahead) - world
    : world - stageWorld(uv - offset, behind);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  vec3 world = stageWorld(uv, depth);
  vec3 ray = world - stageCamera;
  float range = length(ray);
  vec3 dir = ray / range;
  bool sky = depth > 0.99999 || range > 1000.0;

  vec3 base = inputColor.rgb;
  float luma = dot(base, vec3(0.2126, 0.7152, 0.0722));
  float value = sqrt(luma);

  // The set with its lights off: its own colours, low and a little cool,
  // on a square-root response so that a night street does not vanish.
  vec3 night = mix(vec3(luma), base, 0.75) / max(luma, 1e-4) * value * vec3(0.085, 0.085, 0.115);

  // What light there is comes off the backdrop: a pale edge on whatever
  // faces up or sideways. The surface direction comes from the depth
  // picture, taken on the steadier side of each pixel.
  vec3 dx = stageStep(uv, depth, world, vec2(texelSize.x, 0.0));
  vec3 dy = stageStep(uv, depth, world, vec2(0.0, texelSize.y));
  vec3 normal = normalize(cross(dx, dy));
  normal *= -sign(dot(normal, dir));
  float steady = (1.0 - smoothstep(0.01, 0.04, (length(dx) + length(dy)) / max(range, 1.0)))
    * smoothstep(0.12, 0.35, abs(dot(normal, dir)));
  float rim = pow(1.0 - abs(dot(normal, dir)), 2.0) + 0.25 * max(normal.y, 0.0);
  night += BACKLIGHT * rim * steady * (0.3 + 0.7 * value) * 0.1;
  // Lamps and lit windows keep burning, warmer than before.
  night += base * vec3(1.2, 0.95, 0.68) * smoothstep(0.82, 1.0, luma) * 0.9;

  // Scenery gives out. Everything distant becomes part of the backdrop, and
  // nearer buildings go lot by lot as the nerves worsen, leaving a hole
  // through which the backdrop shows. The lots around the physician stay,
  // and so does any room he is in.
  float lift = world.y - stageFloor;
  vec2 lot = floor((world.xz + 9.0) / 30.0);
  float lotAway = distance((lot + 0.5) * 30.0 - 9.0, stageTarget.xz);
  float gone = step(stageHash(lot), stageDrain * 0.6) * step(34.0, lotAway) * step(1e4, stageCeiling);
  float standing = smoothstep(1.0, 1.6, lift);
  float flats = sky ? 0.0 : smoothstep(55.0, 57.0, range) * standing * (1.0 - gone);
  vec3 paint = mix(BACKDROP_LOW, BACKDROP_HIGH, 0.35 + 0.65 * smoothstep(60.0, 220.0, range)) * (0.92 + 0.16 * value);

  vec3 set = mix(night, paint, flats);
  if (gone * standing > 0.5) sky = true;

  if (sky) {
    set = stageBackdrop(dir);
    // The follow spot itself, looking back.
    float facing = max(dot(dir, normalize(stageLamp - stageCamera)), 0.0);
    set += GOLD * stageSpot * (pow(facing, 9000.0) * 3.0 + pow(facing, 160.0) * 0.3);
  }

  // The pool of light: the picture as it was, gilded, with a soft spill of
  // gold on the floor around it.
  vec3 beam = sky ? vec3(0.0) : stageBeam(world);
  vec3 lit = base * vec3(1.9, 1.5, 1.0) + GOLD * (0.05 + 0.16 * value);
  set = mix(set, lit, beam * stageSpot);
  if (!sky) {
    // Low to the floor only, or indoors it draws a line around the walls.
    float spill = exp(-distance(world.xz, stageTarget.xz) / 3.2) * exp(-abs(lift) / 1.2);
    set += GOLD * (0.35 + 0.65 * value) * spill * 0.2 * stageSpot * (1.0 - beam.g);
  }

  // Dust in the beam, so the shaft itself can be seen from outside it.
  float reachEnd = min(range, 70.0);
  // Interleaved gradient noise: a fixed fine dither, so the shaft does not boil.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float shaft = 0.0;
  for (int i = 0; i < 16; i++) {
    vec3 at = stageCamera + dir * reachEnd * ((float(i) + jitter) / 16.0);
    // Thin close to the eye, or first person is a walk through fog.
    shaft += stageBeam(at).g * smoothstep(1.0, 7.0, length(at - stageCamera));
  }
  shaft *= reachEnd / 16.0;
  set += GOLD * shaft * 0.007 * stageSpot;

  // Motes: everywhere a little, and thick where the shaft crosses the view.
  float motes = stageMotes(uv, 26.0, 0.11) + stageMotes(uv + 0.37, 44.0, 0.07) * 0.7;
  set += mix(vec3(0.6, 0.7, 1.0), GOLD, min(shaft * 0.5, 1.0)) * motes * (0.1 + min(shaft, 3.0) * 0.22 * stageSpot);

  outputColor = vec4(mix(base, set, stageDrain), inputColor.a);
}
`;

// Where the lamp hangs, relative to the point it follows.
const LAMP_OFFSET = new Vector3(-11, 30, -15);

export class StageSetEffect extends Effect {
  constructor() {
    super('StageSetEffect', FRAGMENT, {
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map([
        ['stageInvProjection', new Uniform(new Matrix4())],
        ['stageInvView', new Uniform(new Matrix4())],
        ['stageCamera', new Uniform(new Vector3())],
        ['stageLamp', new Uniform(new Vector3())],
        ['stageTarget', new Uniform(new Vector3())],
        ['stageFloor', new Uniform(0)],
        ['stageCeiling', new Uniform(1e5)],
        ['stageDrain', new Uniform(0)],
        ['stageSpot', new Uniform(0)],
        ['stageTime', new Uniform(0)],
      ]),
    });
    this.level = 0;
    this.spot = 0;
    this.struck = -1;
    this.clock = 0;
    this.follow = null;
  }

  // Called every frame by Effects.jsx with the current target from
  // stageSetTarget.
  advance(camera, delta, target, indoors) {
    const step = Math.min(delta, 0.1);
    this.clock += step;
    const uniforms = this.uniforms;

    // The house lights go down over about two seconds; they come up faster.
    const rate = target > this.level ? 0.55 : 0.9;
    this.level += Math.sign(target - this.level) * Math.min(Math.abs(target - this.level), rate * step);

    // The spot strikes once the street is mostly dark, with a lamp's stutter.
    const spotOn = this.level > 0.6;
    if (spotOn && this.struck < 0) {
      this.struck = this.clock;
      playSfx('stage-lamp');
    }
    if (!spotOn) this.struck = -1;
    const sinceStrike = this.clock - this.struck;
    const stutter = spotOn && sinceStrike < 0.55 && Math.sin(sinceStrike * 71) * Math.sin(sinceStrike * 23) < -0.1;
    this.spot += ((spotOn && !stutter ? 1 : 0) - this.spot) * Math.min(1, step * 22);

    // The operator follows by hand: a little late, and never perfectly still.
    const [x, y, z] = gameDebug.player.position;
    if (!this.follow) this.follow = new Vector3(x, y, z);
    // A fast-travel or teleport jump is a cut, not something to chase.
    if (this.follow.distanceToSquared({ x, y, z }) > 400) this.follow.set(x, y, z);
    const catchUp = 1 - Math.exp(-step * 2.6);
    this.follow.x += (x - this.follow.x) * catchUp;
    this.follow.y += (y - this.follow.y) * catchUp;
    this.follow.z += (z - this.follow.z) * catchUp;
    const sway = this.clock * 0.7;
    uniforms.get('stageTarget').value.set(
      this.follow.x + Math.sin(sway) * 0.09 + Math.sin(sway * 2.7) * 0.04,
      this.follow.y + 1.0,
      this.follow.z + Math.cos(sway * 1.3) * 0.09,
    );
    uniforms.get('stageLamp').value.copy(this.follow).add(LAMP_OFFSET);
    uniforms.get('stageFloor').value = this.follow.y;
    uniforms.get('stageCeiling').value = indoors ? this.follow.y + 2.3 : 1e5;

    uniforms.get('stageInvProjection').value.copy(camera.projectionMatrixInverse);
    uniforms.get('stageInvView').value.copy(camera.matrixWorld);
    uniforms.get('stageCamera').value.setFromMatrixPosition(camera.matrixWorld);
    uniforms.get('stageDrain').value = smooth(this.level);
    uniforms.get('stageSpot').value = this.spot;
    // Wrapped so the shader's sines keep their precision in a long session.
    uniforms.get('stageTime').value = this.clock % 628.3;
  }
}
