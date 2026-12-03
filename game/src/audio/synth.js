// Procedural sound sources for the soundscape. Each function returns plain
// Float32Array channels at the given sample rate, so they run (and are tested)
// without a browser. Recordings replace a few of these where a recording is
// clearly better; the rest are built here because a recording of a modern
// street always has a motor car somewhere in it.

export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// RBJ biquad, run in place over part of a buffer.
function biquad(type, sampleRate, frequency, q = 0.707) {
  const w = 2 * Math.PI * Math.min(frequency, sampleRate * 0.45) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === 'lowpass') { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; }
  else if (type === 'highpass') { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; }
  else { b0 = alpha; b1 = 0; b2 = -alpha; } // bandpass, 0 dB peak
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  const c = [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => {
    const y = c[0] * x + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

function filterChain(sampleRate, filters) {
  const stages = filters.map(([type, f, q]) => biquad(type, sampleRate, f, q));
  return (x) => {
    for (const stage of stages) x = stage(x);
    return x;
  };
}

// A burst of filtered noise with an attack and exponential decay (tau, s).
function noiseBurst(out, sampleRate, random, { at = 0, amp = 1, attack = 0.001, tau = 0.02, length, filters = [] }) {
  const start = Math.floor(at * sampleRate);
  const n = Math.min(out.length - start, Math.floor((length ?? tau * 7) * sampleRate));
  const filter = filterChain(sampleRate, filters);
  const attackN = Math.max(1, attack * sampleRate);
  for (let i = 0; i < n; i += 1) {
    const t = i / sampleRate;
    const env = Math.min(1, i / attackN) * Math.exp(-Math.max(0, t - attack) / tau);
    out[start + i] += filter(random() * 2 - 1) * env * amp;
  }
}

// One damped mode: the basic unit of anything struck.
function mode(out, sampleRate, { at = 0, freq, amp = 1, tau = 0.05, glide = 0, phase = 0 }) {
  const start = Math.floor(at * sampleRate);
  const n = Math.min(out.length - start, Math.floor(tau * 8 * sampleRate));
  let p = phase;
  for (let i = 0; i < n; i += 1) {
    const t = i / sampleRate;
    p += 2 * Math.PI * freq * (1 + glide * Math.exp(-t / 0.01)) / sampleRate;
    out[start + i] += Math.sin(p) * amp * Math.exp(-t / tau);
  }
}

function peakNormalize(channels, peak = 0.9) {
  let max = 0;
  for (const ch of channels) for (let i = 0; i < ch.length; i += 1) max = Math.max(max, Math.abs(ch[i]));
  if (max > 0) for (const ch of channels) for (let i = 0; i < ch.length; i += 1) ch[i] *= peak / max;
  return channels;
}

// Crossfades the tail over the head so a loop has no click or jump.
function seamless(channel, sampleRate, fade = 0.25) {
  const n = Math.floor(fade * sampleRate);
  const body = channel.length - n;
  const out = new Float32Array(body);
  out.set(channel.subarray(0, body));
  for (let i = 0; i < n; i += 1) {
    const g = i / n;
    out[i] = channel[i] * Math.sqrt(g) + channel[body + i] * Math.sqrt(1 - g);
  }
  return out;
}

function pinkNoise(length, random) {
  const out = new Float32Array(length);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < length; i += 1) {
    const w = random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return out;
}

function brownNoise(length, random) {
  const out = new Float32Array(length);
  let last = 0;
  for (let i = 0; i < length; i += 1) {
    last = (last + 0.02 * (random() * 2 - 1)) / 1.02;
    out[i] = last * 3.5;
  }
  return out;
}

// Slow random wander in 0..1, for swells and gusts.
function wander(length, sampleRate, random, rate = 0.2) {
  const out = new Float32Array(length);
  let value = random(), target = random(), step = 0;
  const hold = Math.floor(sampleRate / rate);
  for (let i = 0; i < length; i += 1) {
    if (step-- <= 0) { target = random(); step = Math.floor(hold * (0.5 + random())); }
    value += (target - value) * (6 * rate / sampleRate);
    out[i] = value;
  }
  return out;
}

// Iron horseshoe on granite setts: a bright contact, a short stone ring and
// the dull weight of the hoof. `surface` 'gravel' trades the ring for crunch.
export function hoofStrike(sampleRate, seed, surface = 'setts') {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(0.22 * sampleRate));
  const weight = 0.7 + random() * 0.5;
  if (surface === 'setts') {
    noiseBurst(out, sampleRate, random, { amp: 0.9, attack: 0.0004, tau: 0.004, filters: [['highpass', 1800, 0.7]] });
    for (let k = 0; k < 4; k += 1) {
      mode(out, sampleRate, { freq: 1500 + random() * 2600, amp: 0.12 + random() * 0.12, tau: 0.008 + random() * 0.018 });
    }
    noiseBurst(out, sampleRate, random, { amp: 0.25, attack: 0.001, tau: 0.012, filters: [['bandpass', 900 + random() * 500, 1.4]] });
  } else {
    for (let g = 0; g < 26; g += 1) {
      noiseBurst(out, sampleRate, random, {
        at: random() * 0.05, amp: 0.15 + random() * 0.25, attack: 0.0003, tau: 0.002,
        filters: [['bandpass', 1500 + random() * 4500, 2]],
      });
    }
  }
  mode(out, sampleRate, { freq: 140 + random() * 90, amp: 0.55 * weight, tau: 0.03, glide: 0.4 });
  noiseBurst(out, sampleRate, random, { amp: 0.5 * weight, attack: 0.002, tau: 0.025, filters: [['lowpass', 420, 0.8]] });
  if (random() < 0.35) {
    // The shoe sliding a little as it takes weight.
    noiseBurst(out, sampleRate, random, { at: 0.02, amp: 0.06, attack: 0.01, tau: 0.03, filters: [['bandpass', 3500, 1.2]] });
  }
  return peakNormalize([out], 0.8)[0];
}

// Iron tyres over sett joints at a nominal speed, with the body rattling on
// its springs. The engine changes playback rate with real speed.
export function wheelRumble(sampleRate, seed, { seconds = 6, speed = 2.5, settLength = 0.28, wheels = 4, heavy = false } = {}) {
  const random = rng(seed);
  const length = Math.floor((seconds + 0.25) * sampleRate);
  const out = new Float32Array(length);
  const lowpass = filterChain(sampleRate, [['lowpass', heavy ? 260 : 340, 0.7], ['highpass', 55, 0.7]]);
  const floor = brownNoise(length, random);
  for (let i = 0; i < length; i += 1) out[i] = lowpass(floor[i]) * (heavy ? 0.2 : 0.12);
  for (let w = 0; w < wheels; w += 1) {
    let t = random() * 0.2;
    const period = settLength / speed;
    while (t < seconds + 0.2) {
      const hit = 0.25 + random() * 0.55;
      mode(out, sampleRate, { at: t, freq: (heavy ? 55 : 70) + random() * 60, amp: hit * 0.5, tau: 0.03 });
      noiseBurst(out, sampleRate, random, { at: t, amp: hit * 0.45, attack: 0.0008, tau: 0.008, filters: [['bandpass', 700 + random() * 900, 1.1]] });
      if (random() < 0.12) {
        // Loose ironwork and the box shaking on its springs.
        noiseBurst(out, sampleRate, random, { at: t + 0.005, amp: 0.12, attack: 0.001, tau: 0.02, filters: [['bandpass', 1800 + random() * 2200, 3]] });
      }
      t += period * (0.75 + random() * 0.5);
    }
  }
  return peakNormalize([seamless(out, sampleRate)], 0.7)[0];
}

// Harness: buckles, rings and trace chains. Quiet, and only now and then.
export function harnessJingle(sampleRate, seed) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(0.25 * sampleRate));
  const hits = 2 + Math.floor(random() * 3);
  for (let h = 0; h < hits; h += 1) {
    const at = h * (0.015 + random() * 0.03);
    for (let k = 0; k < 3; k += 1) {
      mode(out, sampleRate, { at, freq: 3200 + random() * 4500, amp: 0.1 + random() * 0.1, tau: 0.02 + random() * 0.04 });
    }
    noiseBurst(out, sampleRate, random, { at, amp: 0.08, attack: 0.0003, tau: 0.003, filters: [['highpass', 4000, 0.7]] });
  }
  return peakNormalize([out], 0.6)[0];
}

// The town beyond the park wall in 1896: hundreds of iron tyres and shod
// hooves on stone, far off, with no engine anywhere in it. Stereo, looping.
export function cityRoar(sampleRate, seed, seconds = 24) {
  const random = rng(seed);
  const length = Math.floor((seconds + 0.5) * sampleRate);
  const channels = [new Float32Array(length), new Float32Array(length)];
  for (let c = 0; c < 2; c += 1) {
    const out = channels[c];
    const noise = brownNoise(length, random);
    const swell = wander(length, sampleRate, random, 0.15);
    const lowpass = filterChain(sampleRate, [['lowpass', 420, 0.6]]);
    const lowcut = filterChain(sampleRate, [['highpass', 70, 0.7]]);
    for (let i = 0; i < length; i += 1) out[i] = lowcut(lowpass(noise[i])) * (0.6 + 0.5 * swell[i]) * 0.2;
    // Clatter: hoof clops and wheel knocks at every distance, the near ones
    // bright, the far ones smeared. Denser when the swell is up.
    const events = Math.floor(seconds * 55);
    for (let e = 0; e < events; e += 1) {
      const at = random() * seconds;
      if (random() > 0.4 + 0.6 * swell[Math.floor(at * sampleRate)]) continue;
      const far = random() ** 0.7;
      const cut = 700 + (1 - far) * 2800;
      noiseBurst(out, sampleRate, random, {
        at, amp: 0.05 + (1 - far) * 0.16, attack: 0.001, tau: 0.008 + far * 0.02,
        filters: [['bandpass', 400 + random() * cut, 1.1], ['lowpass', cut, 0.7]],
      });
    }
  }
  return peakNormalize(channels.map((ch) => seamless(ch, sampleRate, 0.5)), 0.7);
}

// Leaves: a dense spray of tiny noise grains. The engine sets the level with
// the gust that is passing through that tree.
export function leafRustle(sampleRate, seed, seconds = 12) {
  const random = rng(seed);
  const length = Math.floor((seconds + 0.25) * sampleRate);
  const out = new Float32Array(length);
  const shimmer = wander(length, sampleRate, random, 1.5);
  const filter = filterChain(sampleRate, [['highpass', 900, 0.7], ['lowpass', 7500, 0.7]]);
  let flutter = 0;
  for (let i = 0; i < length; i += 1) {
    // Leaf flutter: sparse random impulses, not steady hiss.
    if (random() < 0.004 + shimmer[i] * 0.02) flutter = 0.4 + random() * 0.6;
    flutter *= 0.992;
    out[i] = filter((random() * 2 - 1) * (0.25 + flutter));
  }
  return peakNormalize([seamless(out, sampleRate)], 0.6)[0];
}

// A soft low push of air under the leaves; very little in a sheltered park.
export function windBed(sampleRate, seed, seconds = 16) {
  const random = rng(seed);
  const length = Math.floor((seconds + 0.5) * sampleRate);
  const channels = [0, 1].map(() => {
    const noise = pinkNoise(length, random);
    const filter = filterChain(sampleRate, [['lowpass', 380, 0.6], ['highpass', 40, 0.7]]);
    const out = new Float32Array(length);
    for (let i = 0; i < length; i += 1) out[i] = filter(noise[i]);
    return seamless(out, sampleRate, 0.5);
  });
  return peakNormalize(channels, 0.6);
}

// Small water against a stone or turf edge.
export function lap(sampleRate, seed) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(0.6 * sampleRate));
  noiseBurst(out, sampleRate, random, { amp: 0.5, attack: 0.03 + random() * 0.04, tau: 0.08, filters: [['bandpass', 500 + random() * 500, 0.8]] });
  const bubbles = 1 + Math.floor(random() * 4);
  for (let b = 0; b < bubbles; b += 1) {
    // A bubble's pitch rises as it closes.
    mode(out, sampleRate, { at: 0.03 + random() * 0.2, freq: 500 + random() * 900, amp: 0.18, tau: 0.012, glide: -0.35 });
  }
  noiseBurst(out, sampleRate, random, { at: 0.05, amp: 0.15, attack: 0.04, tau: 0.12, filters: [['bandpass', 2500, 0.8]] });
  return peakNormalize([out], 0.6)[0];
}

// A clock's escapement. Tick and tock differ a little, as they do.
export function clockTick(sampleRate, seed, tock = false) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(0.12 * sampleRate));
  noiseBurst(out, sampleRate, random, { amp: 0.6, attack: 0.0002, tau: 0.0015, filters: [['highpass', 2500, 0.7]] });
  for (let k = 0; k < 3; k += 1) {
    mode(out, sampleRate, { freq: (tock ? 2900 : 3400) + random() * 1800, amp: 0.25, tau: 0.004 + random() * 0.004 });
  }
  // The case answering: a hollow wooden box.
  mode(out, sampleRate, { freq: tock ? 610 : 680, amp: 0.3, tau: 0.018 });
  mode(out, sampleRate, { freq: tock ? 1240 : 1310, amp: 0.12, tau: 0.012 });
  return peakNormalize([out], 0.7)[0];
}

// A clock's coiled gong: inharmonic partials with a slow beat between pairs.
export function clockGong(sampleRate, seed, fundamental = 196) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(5 * sampleRate));
  const ratios = [1, 1.006, 2.41, 2.43, 3.98, 5.82, 8.1];
  const amps = [0.5, 0.35, 0.3, 0.2, 0.18, 0.1, 0.05];
  ratios.forEach((ratio, k) => {
    mode(out, sampleRate, { freq: fundamental * ratio, amp: amps[k], tau: 1.6 / (1 + k * 0.45), phase: random() * 6 });
  });
  noiseBurst(out, sampleRate, random, { amp: 0.15, attack: 0.0005, tau: 0.004, filters: [['bandpass', 1800, 1]] });
  return peakNormalize([out], 0.6)[0];
}

// One chirp of a field cricket: three or four pulses of a near-pure tone.
export function cricketChirp(sampleRate, seed, carrier = 4600) {
  const random = rng(seed);
  const pulses = 3 + Math.floor(random() * 2);
  const out = new Float32Array(Math.floor((pulses * 0.032 + 0.02) * sampleRate));
  const f = carrier * (0.97 + random() * 0.06);
  for (let p = 0; p < pulses; p += 1) {
    const start = Math.floor(p * 0.032 * sampleRate);
    const n = Math.floor(0.017 * sampleRate);
    for (let i = 0; i < n; i += 1) {
      const env = Math.sin(Math.PI * i / n) ** 2;
      out[start + i] += Math.sin(2 * Math.PI * f * i / sampleRate) * env * (p === 0 ? 0.7 : 1);
    }
  }
  return peakNormalize([out], 0.5)[0];
}

// A green frog's call, like a loose banjo string: one low pluck.
export function frogPluck(sampleRate, seed) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(0.35 * sampleRate));
  const f = 170 + random() * 50;
  for (let k = 1; k <= 6; k += 1) {
    mode(out, sampleRate, { freq: f * k * (1 + random() * 0.01), amp: 0.5 / k ** 0.8, tau: 0.06 / Math.sqrt(k), glide: 0.1 });
  }
  noiseBurst(out, sampleRate, random, { amp: 0.1, attack: 0.003, tau: 0.02, filters: [['bandpass', 900, 2]] });
  return peakNormalize([out], 0.6)[0];
}

// Footsteps in leather-soled shoes: the heel, then the ball of the foot a
// few hundredths later, and now and then the sole scuffing. Each surface
// answers differently; `surface` is one of setts, flagstone, rock, marble,
// gravel, grass, dirt, wood, carpet ('stone' is flagstone).
export function footstep(sampleRate, seed, surface) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(0.32 * sampleRate));
  const toeAt = 0.045 + random() * 0.035;
  const weight = 0.8 + random() * 0.4;
  const grains = (count, from, to, lo, hi, amp) => {
    for (let g = 0; g < count; g += 1) {
      const at = from + random() ** 1.4 * (to - from);
      noiseBurst(out, sampleRate, random, {
        at, amp: amp * (0.3 + random() * 0.7), attack: 0.0002, tau: 0.0012 + random() * 0.002,
        filters: [['bandpass', lo + random() * (hi - lo), 1.8]],
      });
    }
  };
  const thud = (at, amp, cut = 300, tau = 0.02) => {
    noiseBurst(out, sampleRate, random, { at, amp, attack: 0.002, tau, filters: [['lowpass', cut, 0.7]] });
  };
  if (surface === 'stone') surface = 'flagstone';
  if (surface === 'flagstone' || surface === 'setts' || surface === 'rock' || surface === 'marble') {
    // No tuned ringing: a pitched mode under a step makes stone sound hollow,
    // like cork or foam. A heel on a dirty street is a short broadband snap
    // and the grit under it crunching, with only a little weight below.
    const dirty = { flagstone: 1, setts: 1.6, rock: 1.4, marble: 0.15 }[surface];
    const snap = (at, amp) => {
      noiseBurst(out, sampleRate, random, { at, amp, attack: 0.0002, tau: 0.0016, filters: [['highpass', 700, 0.6], ['lowpass', 6000, 0.6]] });
      noiseBurst(out, sampleRate, random, { at, amp: amp * 0.6, attack: 0.0004, tau: 0.005, filters: [['bandpass', 1200 + random() * 1300, 0.5]] });
    };
    // Setts sit unevenly, so the heel often lands twice in quick succession.
    snap(0, 0.6 * weight);
    if (surface === 'setts' && random() < 0.6) snap(0.005 + random() * 0.007, 0.3 * weight);
    // Sand and grit under the sole, crushed as the weight comes on.
    grains(Math.round(20 * dirty), 0, 0.035, 1800, 6000, 0.2);
    grains(Math.round(12 * dirty), 0.01, 0.05, 900, 2500, 0.14);
    // A little of the body's weight, kept low and short so it does not boom.
    thud(0.001, 0.2 * weight, 200, 0.01);
    // The ball of the foot: a lighter, duller snap and more grit.
    snap(toeAt, 0.3 * weight);
    grains(Math.round(14 * dirty), toeAt, toeAt + 0.04, 1800, 6000, 0.13);
    if (random() < (surface === 'marble' ? 0.2 : 0.55)) {
      // The sole dragging a little on the grit as it pushes off.
      const at = toeAt + 0.01 + random() * 0.02;
      noiseBurst(out, sampleRate, random, { at, amp: 0.05, attack: 0.015, tau: 0.035, filters: [['bandpass', 3000, 0.6]] });
      grains(Math.round(18 * dirty), at, at + 0.07, 2000, 7000, 0.09);
    }
    if (surface === 'marble') {
      // Polished stone in a lobby: a hard, bright click and the hall's answer
      // (the room reverb does the rest).
      noiseBurst(out, sampleRate, random, { amp: 0.25, attack: 0.0002, tau: 0.002, filters: [['bandpass', 3200, 0.8]] });
    }
  } else if (surface === 'gravel') {
    // Heel crunch, the stones rolling as the foot flattens, the toe pushing off.
    grains(45, 0, 0.07, 1200, 6500, 0.4 * weight);
    grains(18, 0.06, 0.11, 1500, 5000, 0.18);
    grains(30, toeAt + 0.03, toeAt + 0.1, 1500, 7000, 0.3 * weight);
    for (let k = 0; k < 4; k += 1) mode(out, sampleRate, { at: random() * 0.12, freq: 2200 + random() * 2500, amp: 0.05, tau: 0.006 });
    thud(0, 0.35 * weight, 220, 0.025);
  } else if (surface === 'grass') {
    // Blades brushing the shoe over a soft, dull landing; summer turf.
    noiseBurst(out, sampleRate, random, { amp: 0.22, attack: 0.014, tau: 0.045, filters: [['bandpass', 1700 + random() * 1000, 0.8]] });
    noiseBurst(out, sampleRate, random, { at: toeAt, amp: 0.12, attack: 0.012, tau: 0.04, filters: [['bandpass', 2100 + random() * 1000, 0.8]] });
    thud(0.004, 0.6 * weight, 170, 0.03);
    grains(6, 0, 0.09, 3000, 6000, 0.035);
    if (random() < 0.12) {
      // A dry twig or a stalk giving.
      const at = 0.01 + random() * 0.05;
      noiseBurst(out, sampleRate, random, { at, amp: 0.15, attack: 0.0002, tau: 0.0015, filters: [['highpass', 2500, 0.7]] });
      mode(out, sampleRate, { at, freq: 1600 + random() * 1500, amp: 0.06, tau: 0.004 });
    }
  } else if (surface === 'dirt') {
    thud(0, 0.6 * weight, 240, 0.025);
    grains(14, 0, 0.05, 900, 3500, 0.1);
    thud(toeAt, 0.25, 300, 0.02);
    noiseBurst(out, sampleRate, random, { at: toeAt, amp: 0.05, attack: 0.01, tau: 0.03, filters: [['bandpass', 1800, 0.7]] });
  } else if (surface === 'wood') {
    noiseBurst(out, sampleRate, random, { amp: 0.4 * weight, attack: 0.0005, tau: 0.004, filters: [['bandpass', 1500 + random() * 800, 1]] });
    mode(out, sampleRate, { freq: 95 + random() * 40, amp: 0.6 * weight, tau: 0.035 });
    mode(out, sampleRate, { freq: 210 + random() * 80, amp: 0.25, tau: 0.025 });
    noiseBurst(out, sampleRate, random, { at: toeAt, amp: 0.15, attack: 0.002, tau: 0.01, filters: [['bandpass', 1800, 1]] });
    if (random() < 0.12) {
      // A board giving under the weight.
      const start = Math.floor((0.05 + random() * 0.05) * sampleRate);
      const n = Math.floor(0.12 * sampleRate);
      const f0 = 300 + random() * 300;
      let p = 0;
      for (let i = 0; i < n && start + i < out.length; i += 1) {
        const t = i / n;
        p += 2 * Math.PI * f0 * (1 + 0.3 * t) / sampleRate;
        const grain = (random() < 0.3 ? 1 : 0.2);
        out[start + i] += Math.sign(Math.sin(p)) * Math.sin(Math.PI * t) * 0.05 * grain;
      }
    }
  } else { // carpet
    noiseBurst(out, sampleRate, random, { amp: 0.5, attack: 0.004, tau: 0.03, filters: [['lowpass', 400, 0.7]] });
    noiseBurst(out, sampleRate, random, { at: toeAt, amp: 0.06, attack: 0.01, tau: 0.03, filters: [['bandpass', 1500, 0.7]] });
  }
  return peakNormalize([out], 0.7)[0];
}

// A steam dummy engine on an elevated line, far off: the exhaust beats
// quickening as it pulls away, the iron trestle drumming under it.
export function distantElTrain(sampleRate, seed, seconds = 22) {
  const random = rng(seed);
  const length = Math.floor(seconds * sampleRate);
  const out = new Float32Array(length);
  const noise = brownNoise(length, random);
  const lowpass = filterChain(sampleRate, [['lowpass', 160, 0.8]]);
  for (let i = 0; i < length; i += 1) {
    const t = i / length;
    out[i] = lowpass(noise[i]) * Math.sin(Math.PI * t) ** 1.5 * 1.4;
  }
  let at = 0.8;
  while (at < seconds - 1) {
    const t = at / seconds;
    const level = Math.sin(Math.PI * t) ** 1.2;
    noiseBurst(out, sampleRate, random, { at, amp: 0.35 * level, attack: 0.01, tau: 0.06, filters: [['bandpass', 380, 0.9], ['lowpass', 900, 0.7]] });
    at += 0.5 - 0.3 * Math.min(1, t * 1.6) + random() * 0.03;
  }
  return peakNormalize([out], 0.6)[0];
}

// A single-cylinder motor wagon at a nominal 10 firings a second: exhaust
// pops through a short pipe, and the chain drive rattling behind them.
export function motorBeat(sampleRate, seed, seconds = 4) {
  const random = rng(seed);
  const length = Math.floor((seconds + 0.25) * sampleRate);
  const out = new Float32Array(length);
  for (let at = 0; at < seconds + 0.2; at += 0.1 * (0.95 + random() * 0.1)) {
    noiseBurst(out, sampleRate, random, { at, amp: 0.7, attack: 0.001, tau: 0.018, filters: [['lowpass', 500, 0.8]] });
    mode(out, sampleRate, { at, freq: 85 + random() * 15, amp: 0.4, tau: 0.03 });
    for (let k = 0; k < 3; k += 1) {
      noiseBurst(out, sampleRate, random, { at: at + random() * 0.08, amp: 0.05, attack: 0.0005, tau: 0.004, filters: [['bandpass', 2500 + random() * 2500, 3]] });
    }
  }
  return peakNormalize([seamless(out, sampleRate)], 0.7)[0];
}

// A stereo impulse response: discrete early reflections, then a diffuse
// tail whose highs die faster than its lows, as they do in real rooms.
export function impulseResponse(sampleRate, seed, { decay = 1, predelay = 0.01, early = [], brightness = 0.6, width = 1 } = {}) {
  const random = rng(seed);
  const length = Math.floor((predelay + decay * 1.1) * sampleRate);
  const channels = [new Float32Array(length), new Float32Array(length)];
  channels.forEach((out, c) => {
    let low = 0;
    for (let i = Math.floor(predelay * sampleRate); i < length; i += 1) {
      const t = i / sampleRate - predelay;
      const env = Math.exp(-6.9 * t / decay);
      // One-pole lowpass that closes as the tail ages.
      const k = Math.max(0.03, brightness * Math.exp(-t / (decay * 0.35)));
      low += k * ((random() * 2 - 1) - low);
      out[i] = low * env * (c === 0 ? 1 : (1 - width * 0.3));
    }
    for (const [time, gain] of early) {
      const at = Math.floor((time + (c ? 0.0015 * width * random() : 0)) * sampleRate);
      if (at < length) out[at] += gain * (0.8 + random() * 0.4);
    }
  });
  // Unit energy, not unit peak: a long noise tail at full peak would be
  // thirty decibels louder than the sound it reverberates.
  for (const out of channels) {
    let energy = 0;
    for (let i = 0; i < out.length; i += 1) energy += out[i] * out[i];
    const scale = 1 / Math.sqrt(energy || 1);
    for (let i = 0; i < out.length; i += 1) out[i] *= scale;
  }
  return channels;
}

// Additive voice: harmonics of a gliding pitch, each weighted by a formant
// envelope, so there is no aliasing and the vowel stays put while pitch moves.
function voiced(out, sampleRate, random, { at = 0, duration, pitch, amp = 1, formants, tremolo = 0, tremoloRate = 9, breath = 0, attack = 0.01, release = 0.04 }) {
  const start = Math.floor(at * sampleRate);
  const n = Math.min(out.length - start, Math.floor(duration * sampleRate));
  const phases = new Float64Array(40);
  const weight = (f) => formants.reduce((sum, [fc, bw, g]) => sum + g / (1 + ((f - fc) / bw) ** 2), 0);
  const weights = new Float64Array(40);
  const breathWeight = weight(2000);
  for (let i = 0; i < n; i += 1) {
    const t = i / sampleRate;
    const u = t / duration;
    const f0 = pitch(u);
    // The formant weights change slowly; refresh them every 64 samples.
    if (i % 64 === 0) for (let k = 1; k <= 40; k += 1) weights[k - 1] = weight(k * f0) / Math.sqrt(k);
    const env = Math.min(1, t / attack) * Math.min(1, (duration - t) / release)
      * (1 - tremolo * (0.5 + 0.5 * Math.sin(2 * Math.PI * tremoloRate * t)));
    let s = 0;
    for (let k = 1; k <= 40 && k * f0 < 9000; k += 1) {
      phases[k - 1] += 2 * Math.PI * k * f0 / sampleRate;
      s += Math.sin(phases[k - 1]) * weights[k - 1];
    }
    if (breath) s += (random() * 2 - 1) * breath * breathWeight;
    out[start + i] += s * env * amp;
  }
}

// A whistled note whose pitch follows a curve; birdsong is built from these.
function whistle(out, sampleRate, random, { at, duration, pitch, amp = 1, harmonic = 0.08, wobble = 0 }) {
  const start = Math.floor(at * sampleRate);
  const n = Math.min(out.length - start, Math.floor(duration * sampleRate));
  let p = 0;
  const wobbleRate = 30 + random() * 40;
  for (let i = 0; i < n; i += 1) {
    const u = i / n;
    const f = pitch(u) * (1 + wobble * Math.sin(2 * Math.PI * wobbleRate * i / sampleRate));
    p += 2 * Math.PI * f / sampleRate;
    const env = Math.sin(Math.PI * Math.min(1, u * 1.15)) ** 1.5;
    out[start + i] += (Math.sin(p) + harmonic * Math.sin(2 * p)) * env * amp;
  }
}

const curve = (a, b, c = b) => (u) => (u < 0.5 ? a + (b - a) * (u * 2) : b + (c - b) * ((u - 0.5) * 2));

// American robin: a run of two to four carolled syllables, each two or three
// quick slurred notes between about 2 and 3.4 kHz.
export function robinPhrase(sampleRate, seed) {
  const random = rng(seed);
  const syllables = 2 + Math.floor(random() * 3);
  const out = new Float32Array(Math.floor((syllables * 0.42 + 0.2) * sampleRate));
  let at = 0.02;
  for (let s = 0; s < syllables; s += 1) {
    const notes = 2 + Math.floor(random() * 2);
    for (let k = 0; k < notes; k += 1) {
      const a = 2000 + random() * 1300;
      const b = 2000 + random() * 1300;
      const d = 0.05 + random() * 0.06;
      whistle(out, sampleRate, random, { at, duration: d, pitch: curve(a, (a + b) / 2 + 300 * (random() - 0.5), b), amp: 0.6 + random() * 0.4, harmonic: 0.12, wobble: 0.006 });
      at += d * (0.85 + random() * 0.2);
    }
    at += 0.12 + random() * 0.14;
  }
  return peakNormalize([out], 0.7)[0];
}

// House sparrow: plain "chirrup" calls in a loose series. The commonest bird
// of the city street in 1896.
export function sparrowChirps(sampleRate, seed) {
  const random = rng(seed);
  const count = 2 + Math.floor(random() * 6);
  const out = new Float32Array(Math.floor((count * 0.32 + 0.2) * sampleRate));
  let at = 0.01;
  const base = 2800 + random() * 900;
  for (let c = 0; c < count; c += 1) {
    const d = 0.07 + random() * 0.05;
    const top = base * (1.1 + random() * 0.25);
    whistle(out, sampleRate, random, { at, duration: d * 0.4, pitch: curve(base * 0.8, top), amp: 0.7, harmonic: 0.5, wobble: 0.02 });
    whistle(out, sampleRate, random, { at: at + d * 0.35, duration: d * 0.65, pitch: curve(top, base, base * 0.9), amp: 0.8, harmonic: 0.45, wobble: 0.025 });
    at += 0.18 + random() * 0.22;
  }
  return peakNormalize([out], 0.7)[0];
}

// Mourning dove: a rising first coo, then three level ones, soft and breathy.
export function doveCoo(sampleRate, seed) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(3.4 * sampleRate));
  const f = 480 + random() * 60;
  const parts = [[0.05, 0.45, curve(f * 0.92, f * 1.12, f * 1.02)], [0.6, 0.75, curve(f * 1.08, f * 1.1, f)], [1.5, 0.55, curve(f, f * 1.02, f * 0.97)], [2.2, 0.55, curve(f, f * 1.02, f * 0.96)]];
  parts.forEach(([at, duration, pitch], k) => {
    whistle(out, sampleRate, random, { at, duration, pitch, amp: k === 1 ? 1 : 0.75, harmonic: 0.06 });
    noiseBurst(out, sampleRate, random, { at, amp: 0.03, attack: duration * 0.4, tau: duration * 0.4, filters: [['bandpass', f * 2, 2]] });
  });
  return peakNormalize([out], 0.6)[0];
}

// Rock pigeon: a throaty rolling coo, with the burr that a dove lacks.
export function pigeonCoo(sampleRate, seed) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(1.4 * sampleRate));
  const f = 330 + random() * 50;
  voiced(out, sampleRate, random, { at: 0.02, duration: 0.25, pitch: curve(f * 0.9, f), amp: 0.5, formants: [[f, 80, 1], [f * 2, 150, 0.2]], tremolo: 0.6, tremoloRate: 28 });
  voiced(out, sampleRate, random, { at: 0.33, duration: 0.75, pitch: curve(f, f * 1.12, f * 0.95), amp: 0.7, formants: [[f, 80, 1], [f * 2, 150, 0.25]], tremolo: 0.7, tremoloRate: 32 });
  return peakNormalize([out], 0.6)[0];
}

// Mallard hen: a run of falling quacks.
export function duckQuacks(sampleRate, seed) {
  const random = rng(seed);
  const count = 1 + Math.floor(random() * 5);
  const out = new Float32Array(Math.floor((count * 0.24 + 0.3) * sampleRate));
  let f = 430 + random() * 60;
  let at = 0.01;
  for (let q = 0; q < count; q += 1) {
    const d = q === 0 ? 0.2 : 0.13;
    voiced(out, sampleRate, random, {
      at, duration: d, pitch: curve(f * 1.05, f, f * 0.85), amp: q === 0 ? 1 : 0.8 - q * 0.1,
      formants: [[1000, 250, 1], [1900, 300, 0.7], [3000, 400, 0.3]], breath: 0.15, attack: 0.008, release: 0.05,
    });
    at += d + 0.06 + random() * 0.04;
    f *= 0.94;
  }
  return peakNormalize([out], 0.6)[0];
}

// A sheep's bleat: a wavering nasal vowel, falling a little.
export function sheepBleat(sampleRate, seed) {
  const random = rng(seed);
  const duration = 0.55 + random() * 0.45;
  const out = new Float32Array(Math.floor((duration + 0.1) * sampleRate));
  const f = 190 + random() * 80;
  voiced(out, sampleRate, random, {
    at: 0.01, duration, pitch: curve(f * 1.08, f, f * 0.9), amp: 1,
    formants: [[700, 180, 1], [1500, 250, 0.6], [2600, 350, 0.25]], tremolo: 0.45, tremoloRate: 8 + random() * 4,
    breath: 0.08, attack: 0.04, release: 0.15,
  });
  return peakNormalize([out], 0.6)[0];
}

// Pigeons taking off together: a clatter of wingbeats fading as they climb.
export function wingClatter(sampleRate, seed) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(1.8 * sampleRate));
  for (let bird = 0; bird < 9; bird += 1) {
    let at = random() * 0.3;
    for (let beat = 0; beat < 10; beat += 1) {
      const fade = 1 - beat / 10;
      noiseBurst(out, sampleRate, random, { at, amp: 0.25 * fade, attack: 0.004, tau: 0.018, filters: [['bandpass', 900 + random() * 1500, 0.8]] });
      at += 0.1 + random() * 0.03;
    }
  }
  return peakNormalize([out], 0.6)[0];
}

// A horse blowing out through its nostrils while it stands.
export function snort(sampleRate, seed) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(0.7 * sampleRate));
  const flutter = 18 + random() * 10;
  const filter = filterChain(sampleRate, [['bandpass', 500 + random() * 300, 0.7], ['lowpass', 2200, 0.7]]);
  const n = Math.floor((0.35 + random() * 0.25) * sampleRate);
  for (let i = 0; i < n; i += 1) {
    const t = i / sampleRate;
    const env = Math.min(1, t / 0.03) * Math.exp(-t / 0.18) * (0.6 + 0.4 * Math.sin(2 * Math.PI * flutter * t));
    out[i] = filter(random() * 2 - 1) * env;
  }
  return peakNormalize([out], 0.6)[0];
}

// A horsecar's wheels crossing a rail joint: the leading and trailing axle.
export function railJoint(sampleRate, seed) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(0.5 * sampleRate));
  for (const at of [0, 0.18 + random() * 0.04]) {
    mode(out, sampleRate, { at, freq: 90 + random() * 20, amp: 0.6, tau: 0.04 });
    noiseBurst(out, sampleRate, random, { at, amp: 0.4, attack: 0.0005, tau: 0.01, filters: [['bandpass', 1400 + random() * 800, 1.5]] });
    mode(out, sampleRate, { at, freq: 1900 + random() * 900, amp: 0.1, tau: 0.03 });
  }
  return peakNormalize([out], 0.6)[0];
}

// ---- The street up close ----------------------------------------------

// A busy avenue heard from its kerb: cabs and drays passing at a trot, iron
// tyres grinding over the setts, now and then a whip. Stereo, looping; the
// passes sweep left to right and back so the street has width.
export function streetClatter(sampleRate, seed, seconds = 20) {
  const random = rng(seed);
  const length = Math.floor((seconds + 0.5) * sampleRate);
  const channels = [new Float32Array(length), new Float32Array(length)];
  const grind = brownNoise(length, random);
  const grindFilter = [0, 1].map(() => filterChain(sampleRate, [['bandpass', 380, 0.6], ['lowpass', 1400, 0.7]]));
  const swell = wander(length, sampleRate, random, 0.25);
  for (let c = 0; c < 2; c += 1) {
    for (let i = 0; i < length; i += 1) channels[c][i] = grindFilter[c](grind[i]) * (0.25 + 0.3 * swell[i]) * 0.5;
  }
  const passes = Math.round(seconds / 3.2);
  for (let p = 0; p < passes; p += 1) {
    const start = (p / passes) * seconds + random() * 1.5;
    const span = Math.min(5 + random() * 4, seconds - start);
    if (span < 2) continue;
    const dir = random() < 0.5 ? 1 : -1;
    const heavy = random() < 0.35;
    const near = 0.45 + random() * 0.55;
    const mono = new Float32Array(Math.floor((span + 0.3) * sampleRate));
    const stride = heavy ? 0.42 : 0.33;
    for (let at = 0; at < span; at += stride * (0.95 + random() * 0.1)) {
      for (const offset of [0, 0.5]) {
        const t = at + offset * stride;
        noiseBurst(mono, sampleRate, random, { at: t, amp: 0.5, attack: 0.0004, tau: 0.005, filters: [['highpass', 1600, 0.7]] });
        mode(mono, sampleRate, { at: t, freq: 160 + (offset ? 30 : 0), amp: 0.25, tau: 0.02 });
      }
    }
    // Wheels over the joints of the setts, a knock every few centimetres.
    const knock = filterChain(sampleRate, [['bandpass', 1000, 0.8]]);
    for (let t = 0; t < span; t += 0.045 + random() * 0.03) {
      const hit = (heavy ? 0.35 : 0.22) * (0.4 + random() * 0.6);
      const from = Math.floor(t * sampleRate);
      for (let i = 0; i < 0.035 * sampleRate && from + i < mono.length; i += 1) {
        mono[from + i] += knock(random() * 2 - 1) * hit * Math.exp(-i / (0.007 * sampleRate));
      }
    }
    if (random() < 0.25) {
      // A whip cracked over the team.
      noiseBurst(mono, sampleRate, random, { at: span * (0.3 + random() * 0.4), amp: 0.6, attack: 0.0002, tau: 0.0025, filters: [['highpass', 2500, 0.7]] });
    }
    // Closest halfway through, panned with the sweep.
    const from = Math.floor(start * sampleRate);
    for (let i = 0; i < mono.length && from + i < length; i += 1) {
      const u = Math.min(1, i / (span * sampleRate));
      const level = near * Math.sin(Math.PI * u) ** 1.6;
      const pan = dir * (u * 2 - 1) * 0.9;
      channels[0][from + i] += mono[i] * level * Math.sqrt((1 - pan) / 2);
      channels[1][from + i] += mono[i] * level * Math.sqrt((1 + pan) / 2);
    }
  }
  return peakNormalize(channels.map((ch) => seamless(ch, sampleRate, 0.5)), 0.7);
}

// ---- Voices ------------------------------------------------------------

// Speech-like sound from a line of text. Its letters drive a small formant
// synthesizer, so a shout has the rhythm, stress and pitch of the words
// without being real speech. The words themselves are on screen.

// Formants (F1, F2, F3 in Hz).
const VOWELS = {
  a: [730, 1090, 2440], e: [530, 1840, 2480], i: [390, 1990, 2550], o: [570, 840, 2410], u: [520, 1190, 2390],
  y: [390, 1990, 2550], ee: [270, 2290, 3010], ea: [270, 2290, 3010], oo: [300, 870, 2240], ou: [620, 1050, 2400],
  ow: [650, 1100, 2400], ai: [600, 1750, 2500], ay: [500, 1850, 2500], oi: [550, 1100, 2450], er: [490, 1350, 1690],
};
const SONORANTS = {
  l: [360, 1300, 2700], r: [420, 1300, 1600], w: [300, 610, 2200], m: [250, 1200, 2200], n: [250, 1600, 2600],
  v: [300, 1400, 2400], j: [300, 2000, 2700], z: [300, 1700, 2500], ng: [250, 1900, 2600],
};
// Noise: centre Hz, Q, level.
const HISS = { s: [6500, 2, 0.4], z: [6000, 2, 0.2], sh: [3000, 1.6, 0.4], ch: [3200, 1.6, 0.4], f: [5000, 0.6, 0.15], th: [5500, 0.6, 0.1], v: [4500, 0.6, 0.06], j: [3000, 1.6, 0.2] };
const STOPS = { p: [900, false], b: [800, true], t: [4000, false], d: [3300, true], k: [2000, false], g: [1800, true] };
const SPELL = { c: 'k', q: 'k', x: 'ks', ck: 'k', ph: 'f', wh: 'w', qu: 'kw', gh: '', kn: 'n' };

function segmentText(text) {
  const segments = [];
  const words = String(text).toLowerCase().replace(/[’']/g, '').match(/[a-z]+|[,;:]|[.!?—-]+/g) ?? [];
  for (const word of words) {
    if (!/[a-z]/.test(word)) {
      segments.push({ type: 'gap', dur: /[,;:]/.test(word) ? 0.16 : 0.3, mark: word });
      continue;
    }
    // A final silent e, and doubled consonants, as spelling not sound.
    let w = word.length > 2 && /[^aeiou]e$/.test(word) ? word.slice(0, -1) : word;
    w = w.replace(/([^aeiou])\1/g, '$1');
    let stressed = false;
    for (let i = 0; i < w.length;) {
      const two = w.slice(i, i + 2);
      if (SPELL[two] !== undefined || VOWELS[two] || SONORANTS[two] || HISS[two]) {
        if (SPELL[two] !== undefined) { pushSound(segments, SPELL[two], () => { const s = !stressed; stressed = true; return s; }); }
        else pushSound(segments, two, () => { const s = !stressed; stressed = true; return s; });
        i += 2;
        continue;
      }
      const one = SPELL[w[i]] ?? w[i];
      pushSound(segments, one, () => { const s = !stressed; stressed = true; return s; });
      i += 1;
    }
    segments.push({ type: 'gap', dur: 0.025 });
  }
  return segments;
}

function pushSound(segments, sound, stress) {
  if (sound.length > 1 && !VOWELS[sound] && !SONORANTS[sound] && !HISS[sound]) {
    for (const ch of sound) pushSound(segments, ch, stress);
    return;
  }
  if (!sound) return;
  if (VOWELS[sound]) {
    const s = stress();
    segments.push({ type: 'vowel', f: VOWELS[sound], dur: s ? 0.15 : 0.075, stress: s });
  } else if (sound === 'h') segments.push({ type: 'h', dur: 0.05 });
  else if (STOPS[sound]) segments.push({ type: 'stop', burst: STOPS[sound][0], voiced: STOPS[sound][1], dur: 0.06 });
  else if (SONORANTS[sound] || HISS[sound]) {
    segments.push({ type: 'cons', f: SONORANTS[sound] ?? null, hiss: HISS[sound] ?? null, dur: HISS[sound] ? 0.08 : 0.055, nasal: sound === 'm' || sound === 'n' || sound === 'ng' });
  }
}

const VOICE_PITCH = { man: 112, gruff: 95, woman: 205, boy: 255 };

// `voice` sets the pitch; `loud` is a raised voice: higher, brighter, slower.
export function speech(sampleRate, seed, text = 'Hey there! Mind yourself.', voice = 'man', loud = true) {
  const random = rng(seed);
  const segments = segmentText(text);
  const pace = (loud ? 1.12 : 1) * (0.92 + random() * 0.16);
  let total = 0.05;
  for (const s of segments) { s.at = total; s.dur *= pace; total += s.dur; }
  const length = Math.floor((total + 0.35) * sampleRate);
  const out = new Float32Array(length);
  const base = (VOICE_PITCH[voice] ?? 112) * (loud ? 1.35 : 1) * (0.93 + random() * 0.14);
  // Phrase ends (punctuation) for the falling or rising line.
  const phrases = [];
  let from = 0;
  for (const s of segments) {
    if (s.type === 'gap' && s.mark) { phrases.push({ from, to: s.at, mark: s.mark }); from = s.at + s.dur; }
  }
  phrases.push({ from, to: total, mark: '.' });
  for (const s of segments) if (s.hiss) s.filter = filterChain(sampleRate, [['bandpass', s.hiss[0], s.hiss[1]]]);
  let phraseIndex = 0;
  const resonators = [0, 1, 2, 3].map(() => ({ y1: 0, y2: 0, a: 0, b: 0, c: 0 }));
  const bandwidths = [80, 110, 160, 250];
  const formants = [500, 1500, 2500, 3500];
  let target = [500, 1500, 2500];
  let voicing = 0, aspiration = 0, phase = 0, drift = 0, last = 0, seg = 0, burst = 0, burstFilter = null;
  let hissLevel = 0, hissFilter = null;
  const smoothF = 1 - Math.exp(-1 / (0.018 * sampleRate));
  const smoothA = 1 - Math.exp(-1 / (0.008 * sampleRate));
  const lowcut = filterChain(sampleRate, [['highpass', 90, 0.7]]);
  const burstDecay = Math.exp(-1 / (0.006 * sampleRate));
  // Takes the buzz off the top that a plain pulse source leaves.
  const tilt = filterChain(sampleRate, [['lowpass', loud ? 4200 : 3400, 0.6]]);
  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate;
    while (seg < segments.length - 1 && t >= segments[seg].at + segments[seg].dur) seg += 1;
    const s = segments[seg];
    const inside = s && t >= s.at && t < s.at + s.dur;
    let wantVoice = 0, wantAsp = 0, wantHiss = 0;
    if (inside) {
      const u = (t - s.at) / s.dur;
      if (s.type === 'vowel') { target = s.f; wantVoice = s.stress ? 1 : 0.75; }
      else if (s.type === 'h') { const next = segments[seg + 1]; if (next?.f) target = next.f; wantAsp = 0.5; }
      else if (s.type === 'cons') {
        if (s.f) { target = s.f; wantVoice = s.nasal ? 0.35 : 0.45; }
        if (s.hiss) { hissFilter = s.filter; wantHiss = s.hiss[2]; }
      } else if (s.type === 'stop') {
        wantVoice = s.voiced && u < 0.6 ? 0.12 : 0;
        if (u >= 0.6 && !s.fired) {
          s.fired = true;
          burst = s.voiced ? 0.5 : 0.9;
          burstFilter = filterChain(sampleRate, [['bandpass', s.burst, 0.9]]);
        }
      }
    }
    voicing += (wantVoice - voicing) * smoothA;
    aspiration += (wantAsp - aspiration) * smoothA;
    hissLevel += (wantHiss - hissLevel) * smoothA;
    if (i % 16 === 0) {
      for (let k = 0; k < 3; k += 1) formants[k] += (target[k] * (k === 0 && loud ? 1.12 : 1) - formants[k]) * Math.min(1, smoothF * 16);
      for (let k = 0; k < 4; k += 1) {
        const r = resonators[k];
        const bw = bandwidths[k] * (k === 0 && voicing < 0.4 ? 1.6 : 1);
        r.c = -Math.exp(-2 * Math.PI * bw / sampleRate);
        r.b = 2 * Math.exp(-Math.PI * bw / sampleRate) * Math.cos(2 * Math.PI * formants[k] / sampleRate);
        r.a = 1 - r.b - r.c;
      }
    }
    // Pitch: a falling line through each phrase, up on stressed vowels, up at
    // the end of a question, with a little slow wander.
    while (phraseIndex < phrases.length - 1 && t > phrases[phraseIndex].to + 0.01) phraseIndex += 1;
    const phrase = phrases[phraseIndex];
    const along = Math.min(1, Math.max(0, (t - phrase.from) / Math.max(0.2, phrase.to - phrase.from)));
    let f0 = base * (1.12 - 0.3 * along);
    if (phrase.mark.includes('?')) f0 *= 1 + 0.35 * Math.max(0, (along - 0.7) / 0.3);
    if (phrase.mark.includes('!')) f0 *= 1.08;
    if (s?.stress && inside) f0 *= 1 + 0.12 * Math.sin(Math.PI * (t - s.at) / s.dur);
    drift += (random() * 2 - 1) * 0.002;
    drift *= 0.9995;
    f0 *= 1 + drift + 0.012 * Math.sin(2 * Math.PI * 5.5 * t);
    phase += f0 / sampleRate;
    if (phase >= 1) phase -= 1;
    // Rosenberg glottal pulse, differentiated for the lips.
    const open = 0.4, close = 0.16;
    const g = phase < open ? 0.5 * (1 - Math.cos(Math.PI * phase / open))
      : phase < open + close ? Math.cos(Math.PI * (phase - open) / (2 * close)) : 0;
    const pulse = (g - last) * 6;
    last = g;
    const breath = (random() * 2 - 1) * (loud ? 0.06 : 0.09) * (phase < open + close ? 1 : 0.3);
    let x = (pulse + breath) * voicing + (random() * 2 - 1) * aspiration * 0.4;
    for (const r of resonators) {
      const y = r.a * x + r.b * r.y1 + r.c * r.y2;
      r.y2 = r.y1; r.y1 = y; x = y;
    }
    let sample = x;
    if (hissLevel > 0.001 && hissFilter) sample += hissFilter(random() * 2 - 1) * hissLevel;
    if (burst > 0.001) { sample += burstFilter(random() * 2 - 1) * burst; burst *= burstDecay; }
    out[i] = tilt(lowcut(sample));
  }
  return peakNormalize([out], 0.8)[0];
}

const MURMUR_WORDS = ('well the and said no I think so yes quite there going morning father mister dear what oh never '
  + 'with that then see down town to day price of it you know really a fine very good how is she he was at '
  + 'last week ever such Sunday market my word').split(' ');

// Many people talking at once a little way off: no words come through, only
// the rise and fall of conversation and a laugh now and then. Stereo, looping.
export function crowdMurmur(sampleRate, seed, seconds = 14) {
  const random = rng(seed);
  const length = Math.floor((seconds + 0.5) * sampleRate);
  const channels = [new Float32Array(length), new Float32Array(length)];
  // Two dozen lines, made at half rate (little above 2 kHz survives the
  // softening) and reused at different pitches by many talkers, so no single
  // voice stands out of the hubbub.
  const voices = ['man', 'man', 'gruff', 'woman', 'woman', 'boy'];
  const half = sampleRate / 2;
  const clips = Array.from({ length: 24 }, (_, k) => {
    const words = Array.from({ length: 3 + Math.floor(random() * 7) }, () => MURMUR_WORDS[Math.floor(random() * MURMUR_WORDS.length)]);
    return speech(half, Math.floor(random() * 1e6), `${words.join(' ')}${random() < 0.2 ? '?' : '.'}`, voices[k % voices.length], false);
  });
  for (let c = 0; c < 2; c += 1) {
    const near = new Float32Array(length);
    const far = new Float32Array(length);
    for (let talker = 0; talker < 18; talker += 1) {
      // A few talkers are nearer and clearer; most are further off and blur.
      const distant = talker >= 4;
      const into = distant ? far : near;
      const level = (distant ? 0.12 : 0.25) * (0.5 + random() * 0.5);
      const rate = 0.42 + random() * 0.16; // half-rate clip, pitch +-15%
      let at = random() * 3;
      while (at < seconds) {
        const clip = clips[Math.floor(random() * clips.length)];
        const start = Math.floor(at * sampleRate);
        const n = Math.floor(clip.length / rate);
        for (let i = 0; i < n && start + i < length; i += 1) {
          const j = i * rate, k = Math.floor(j);
          into[start + i] += (clip[k] + ((clip[k + 1] ?? 0) - clip[k]) * (j - k)) * level;
        }
        at += n / sampleRate + 0.2 + random() * 1.8;
      }
    }
    const soften = filterChain(sampleRate, [['lowpass', 2200, 0.7]]);
    const blur = filterChain(sampleRate, [['lowpass', 1100, 0.6], ['highpass', 120, 0.7]]);
    for (let i = 0; i < length; i += 1) channels[c][i] = soften(near[i]) + blur(far[i]);
  }
  return peakNormalize(channels.map((ch) => seamless(ch, sampleRate, 0.5)), 0.6);
}

// ---- The player's body ---------------------------------------------------

// One breath while running: out is a voiced-edged huff, in a thinner draw.
export function breath(sampleRate, seed, inhale = false) {
  const random = rng(seed);
  const seconds = inhale ? 0.32 : 0.28;
  const out = new Float32Array(Math.floor((seconds + 0.05) * sampleRate));
  const filter = filterChain(sampleRate, inhale
    ? [['bandpass', 1800 + random() * 500, 0.9], ['highpass', 500, 0.7]]
    : [['bandpass', 900 + random() * 300, 0.8], ['lowpass', 3000, 0.7]]);
  const n = Math.floor(seconds * sampleRate);
  for (let i = 0; i < n; i += 1) {
    const u = i / n;
    const env = Math.sin(Math.PI * Math.min(1, u * (inhale ? 1.1 : 1.4))) ** (inhale ? 1.5 : 0.8);
    out[i] = filter(random() * 2 - 1) * env;
  }
  return peakNormalize([out], 0.6)[0];
}

// The small grunt of effort at take-off.
export function jumpEffort(sampleRate, seed) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(0.4 * sampleRate));
  const voice = speech(sampleRate, seed, random() < 0.5 ? 'hup' : 'huh', 'man', false);
  for (let i = 0; i < Math.min(out.length, voice.length); i += 1) out[i] = voice[i] * 0.5;
  noiseBurst(out, sampleRate, random, { amp: 0.25, attack: 0.03, tau: 0.06, filters: [['bandpass', 1200, 0.6]] });
  return peakNormalize([out], 0.6)[0];
}

// Landing from a jump or a fall: both heels at once, the body's weight, the
// coat settling. `surface` as for footsteps.
export function landing(sampleRate, seed, surface = 'stone') {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(0.45 * sampleRate));
  const heel = footstep(sampleRate, seed, surface);
  const heel2 = footstep(sampleRate, seed + 7, surface);
  const offset = Math.floor((0.012 + random() * 0.02) * sampleRate);
  for (let i = 0; i < heel.length; i += 1) {
    out[i] += heel[i] * 0.8;
    if (i + offset < out.length) out[i + offset] += heel2[i] * 0.6;
  }
  mode(out, sampleRate, { freq: 62 + random() * 15, amp: 0.6, tau: 0.05 });
  noiseBurst(out, sampleRate, random, { amp: 0.5, attack: 0.003, tau: 0.04, filters: [['lowpass', 260, 0.7]] });
  noiseBurst(out, sampleRate, random, { at: 0.03, amp: 0.12, attack: 0.03, tau: 0.08, filters: [['bandpass', 1500, 0.6]] });
  return peakNormalize([out], 0.8)[0];
}

// Wool coat and trousers brushing, for a running stride or a throw.
export function clothSwish(sampleRate, seed, seconds = 0.22) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor((seconds + 0.05) * sampleRate));
  const filter = filterChain(sampleRate, [['bandpass', 1100 + random() * 900, 0.7], ['lowpass', 4000, 0.7]]);
  const n = Math.floor(seconds * sampleRate);
  for (let i = 0; i < n; i += 1) {
    const u = i / n;
    out[i] = filter(random() * 2 - 1) * Math.sin(Math.PI * u) ** 2;
  }
  return peakNormalize([out], 0.6)[0];
}

// ---- Things hitting things -----------------------------------------------

// `kind`: 'soft' (fruit, a cabbage), 'paper', 'glass', 'wood' (a cart going
// to pieces), 'body' (a person struck).
export function impact(sampleRate, seed, kind = 'soft') {
  const random = rng(seed);
  const seconds = kind === 'glass' ? 1.4 : kind === 'wood' ? 1.1 : 0.35;
  const out = new Float32Array(Math.floor(seconds * sampleRate));
  if (kind === 'soft') {
    mode(out, sampleRate, { freq: 110 + random() * 60, amp: 0.6, tau: 0.03, glide: 0.5 });
    noiseBurst(out, sampleRate, random, { amp: 0.5, attack: 0.001, tau: 0.02, filters: [['lowpass', 900, 0.8]] });
    noiseBurst(out, sampleRate, random, { at: 0.004, amp: 0.2, attack: 0.002, tau: 0.03, filters: [['bandpass', 2400, 1]] });
  } else if (kind === 'paper') {
    noiseBurst(out, sampleRate, random, { amp: 0.7, attack: 0.0005, tau: 0.012, filters: [['bandpass', 1800, 0.7]] });
    noiseBurst(out, sampleRate, random, { at: 0.01, amp: 0.25, attack: 0.01, tau: 0.06, filters: [['highpass', 2500, 0.7]] });
  } else if (kind === 'body') {
    mode(out, sampleRate, { freq: 85 + random() * 30, amp: 0.7, tau: 0.04 });
    noiseBurst(out, sampleRate, random, { amp: 0.45, attack: 0.002, tau: 0.025, filters: [['lowpass', 600, 0.7]] });
    noiseBurst(out, sampleRate, random, { at: 0.01, amp: 0.15, attack: 0.01, tau: 0.05, filters: [['bandpass', 1400, 0.6]] });
  } else if (kind === 'glass') {
    noiseBurst(out, sampleRate, random, { amp: 0.8, attack: 0.0003, tau: 0.01, filters: [['highpass', 2000, 0.7]] });
    for (let k = 0; k < 40; k += 1) {
      const at = random() ** 1.8 * 1.1;
      mode(out, sampleRate, { at, freq: 2500 + random() * 6000, amp: (0.25 + random() * 0.3) * (1 - at / 1.3), tau: 0.01 + random() * 0.05 });
    }
  } else {
    // Splintering boards and a heavier body coming down.
    mode(out, sampleRate, { freq: 70 + random() * 30, amp: 0.7, tau: 0.08 });
    for (let k = 0; k < 30; k += 1) {
      const at = random() ** 1.5 * 0.7;
      noiseBurst(out, sampleRate, random, { at, amp: (0.2 + random() * 0.5) * (1 - at), attack: 0.0005, tau: 0.006 + random() * 0.02, filters: [['bandpass', 500 + random() * 2500, 1.3]] });
      if (random() < 0.4) mode(out, sampleRate, { at, freq: 180 + random() * 500, amp: 0.15, tau: 0.03 });
    }
  }
  return peakNormalize([out], 0.8)[0];
}

// A thrown thing leaving the hand.
export function whoosh(sampleRate, seed) {
  const random = rng(seed);
  const seconds = 0.3;
  const out = new Float32Array(Math.floor((seconds + 0.05) * sampleRate));
  const n = Math.floor(seconds * sampleRate);
  let state = filterChain(sampleRate, [['bandpass', 600, 1.2]]);
  for (let i = 0; i < n; i += 1) {
    const u = i / n;
    if (i % 256 === 0) state = filterChain(sampleRate, [['bandpass', 500 + 1800 * Math.sin(Math.PI * u), 1.2]]);
    out[i] = state(random() * 2 - 1) * Math.sin(Math.PI * u) ** 2;
  }
  return peakNormalize([out], 0.5)[0];
}
