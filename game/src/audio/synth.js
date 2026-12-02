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

// Footsteps in leather-soled shoes. Heel then a lighter toe, per surface.
export function footstep(sampleRate, seed, surface) {
  const random = rng(seed);
  const out = new Float32Array(Math.floor(0.3 * sampleRate));
  const toeAt = 0.035 + random() * 0.025;
  if (surface === 'stone' || surface === 'marble') {
    noiseBurst(out, sampleRate, random, { amp: 0.7, attack: 0.0003, tau: 0.003, filters: [['bandpass', 2600 + random() * 1600, 1.1]] });
    mode(out, sampleRate, { freq: 110 + random() * 60, amp: 0.35, tau: 0.018 });
    noiseBurst(out, sampleRate, random, { at: toeAt, amp: 0.3, attack: 0.002, tau: 0.008, filters: [['bandpass', 3000 + random() * 2000, 1.3]] });
    if (random() < 0.5) noiseBurst(out, sampleRate, random, { at: toeAt, amp: 0.06, attack: 0.01, tau: 0.03, filters: [['highpass', 3500, 0.7]] });
  } else if (surface === 'gravel') {
    for (let g = 0; g < 70; g += 1) {
      const at = random() ** 1.6 * 0.13;
      noiseBurst(out, sampleRate, random, {
        at, amp: 0.1 + random() * 0.35, attack: 0.0002, tau: 0.0015 + random() * 0.002,
        filters: [['bandpass', 1200 + random() * 6000, 1.6]],
      });
    }
    noiseBurst(out, sampleRate, random, { amp: 0.4, attack: 0.002, tau: 0.02, filters: [['lowpass', 300, 0.7]] });
  } else if (surface === 'grass') {
    noiseBurst(out, sampleRate, random, { amp: 0.35, attack: 0.015, tau: 0.04, filters: [['bandpass', 1800 + random() * 1200, 0.7]] });
    noiseBurst(out, sampleRate, random, { amp: 0.25, attack: 0.004, tau: 0.02, filters: [['lowpass', 220, 0.7]] });
    for (let g = 0; g < 8; g += 1) {
      noiseBurst(out, sampleRate, random, { at: random() * 0.07, amp: 0.05, attack: 0.0004, tau: 0.002, filters: [['bandpass', 4000 + random() * 3000, 2]] });
    }
  } else if (surface === 'wood') {
    noiseBurst(out, sampleRate, random, { amp: 0.4, attack: 0.0005, tau: 0.004, filters: [['bandpass', 1500 + random() * 800, 1]] });
    mode(out, sampleRate, { freq: 95 + random() * 40, amp: 0.6, tau: 0.035 });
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
