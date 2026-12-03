// The spatial audio engine under the ambient soundscape: one listener, point
// emitters with distance, air absorption and a reverb send, and the room or
// street reverb they share. What plays where is decided in audio/ambience.js.

import { getAmbienceOutput } from './sound.js';
import { impulseResponse } from './synth.js';
import { gameDebug } from '../debug.js';

let engine = null;

// Decay in seconds; early reflections as [delay s, gain]. The street's early
// taps are the facades across the road: about 6 to 16 m of brick and stone.
const ROOMS = {
  park: { decay: 0.9, predelay: 0.025, brightness: 0.4, early: [[0.041, 0.12], [0.067, 0.08]] },
  street: {
    decay: 1.6, predelay: 0.006, brightness: 0.65,
    early: [[0.019, 0.5], [0.031, 0.32], [0.047, 0.36], [0.062, 0.22], [0.088, 0.18], [0.115, 0.1]],
  },
  office: { decay: 0.55, predelay: 0.003, brightness: 0.5, early: [[0.007, 0.4], [0.011, 0.3], [0.016, 0.25], [0.023, 0.2]] },
  foyer: { decay: 1.3, predelay: 0.006, brightness: 0.6, early: [[0.012, 0.4], [0.02, 0.3], [0.031, 0.25]] },
  room: { decay: 0.7, predelay: 0.004, brightness: 0.55, early: [[0.008, 0.4], [0.013, 0.3], [0.021, 0.2]] },
  lab: { decay: 1.05, predelay: 0.005, brightness: 0.7, early: [[0.01, 0.4], [0.019, 0.3], [0.028, 0.25]] },
  hall: { decay: 2.3, predelay: 0.012, brightness: 0.62, early: [[0.021, 0.35], [0.034, 0.3], [0.05, 0.25], [0.07, 0.2]] },
};

let live = null;

export function soundscapeEngine() {
  if (engine) return engine;
  return createEngine(getAmbienceOutput());
}

// Points the soundscape at another context, such as an OfflineAudioContext
// for scripts/listen.mjs; restoreEngine() puts the browser's back.
export function useEngineOn(context, output) {
  live ??= engine;
  engine = null;
  queue.length = 0;
  waiting.clear();
  return createEngine({ context, output });
}

export function restoreEngine() {
  engine = live;
  live = null;
  queue.length = 0;
  waiting.clear();
  if (engine) gameDebug.soundscape = engine;
}

export function pendingSounds() {
  return waiting.size;
}

function createEngine(audio) {
  if (!audio) return null;
  const { context } = audio;
  // A gentle glue compressor: dozens of quiet sources summing must never clip.
  const bus = context.createGain();
  const glue = context.createDynamicsCompressor();
  glue.threshold.value = -14;
  glue.knee.value = 12;
  glue.ratio.value = 2.5;
  glue.attack.value = 0.02;
  glue.release.value = 0.4;
  // Overall trim: the layers' own levels were set loud against each other.
  const trim = context.createGain();
  trim.gain.value = 0.4;
  bus.connect(glue).connect(trim).connect(audio.output);
  const reverbIn = context.createGain();
  engine = {
    context,
    bus,
    output: audio.output,
    reverbIn,
    reverbs: new Map(),
    buffers: new Map(),
    listener: { x: 0, y: 0, z: 0 },
  };
  gameDebug.soundscape = engine;
  return engine;
}

// A synth.js sound as an AudioBuffer, or null while a worker builds it.
// Generating takes up to a few hundred milliseconds per sound, so a zone's
// ninety-odd sounds are shared over a few workers, and the long beds (city,
// wind, crowd) jump the queue: they are what makes a place sound like itself.
let worker = null;
const waiting = new Map();
const queue = [];
let nextJob = 0;

function workerPool() {
  if (worker) return worker;
  const count = Math.max(1, Math.min(4, (navigator.hardwareConcurrency ?? 4) - 1));
  try {
    worker = Array.from({ length: count }, () => {
      const w = new Worker(new URL('./synthWorker.js', import.meta.url), { type: 'module' });
      w.busy = null;
      w.addEventListener('message', ({ data }) => {
        const job = w.busy;
        w.busy = null;
        if (job && job.id === data.id) job.store(data.channels);
        pump();
      });
      return w;
    });
  } catch {
    worker = [];
  }
  return worker;
}

function pump() {
  const pool = workerPool();
  if (!pool.length) {
    // No workers (an old browser): build on the main thread, one per frame.
    const job = queue.shift();
    if (job) import('./synth.js').then((synth) => {
      const result = synth[job.fn](job.sampleRate, ...job.args);
      job.store(Array.isArray(result) ? result : [result]);
      pump();
    });
    return;
  }
  for (const w of pool) {
    if (w.busy || !queue.length) continue;
    w.busy = queue.shift();
    const { id, fn, args, sampleRate } = w.busy;
    w.postMessage({ id, fn, args, sampleRate });
  }
}

function request(key, fn, args, urgent = false) {
  const e = engine;
  if (e.buffers.has(key) || waiting.has(key)) return;
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  waiting.set(key, promise);
  const store = (channels) => {
    // A worker answering after useEngineOn/restoreEngine swapped contexts.
    if (engine !== e) return;
    const audioBuffer = e.context.createBuffer(channels.length, channels[0].length, e.context.sampleRate);
    channels.forEach((data, index) => audioBuffer.copyToChannel(data, index));
    e.buffers.set(key, audioBuffer);
    waiting.delete(key);
    resolve(audioBuffer);
  };
  const job = { id: nextJob++, fn, args, sampleRate: e.context.sampleRate, store };
  if (urgent) queue.unshift(job);
  else queue.push(job);
  pump();
}

export function sound(fn, ...args) {
  const e = soundscapeEngine();
  if (!e) return null;
  const key = `${fn}:${JSON.stringify(args)}`;
  const cached = e.buffers.get(key);
  if (cached) return cached;
  request(key, fn, args);
  return null;
}

export function soundReady(fn, ...args) {
  const e = soundscapeEngine();
  if (!e) return Promise.resolve(null);
  const key = `${fn}:${JSON.stringify(args)}`;
  if (e.buffers.has(key)) return Promise.resolve(e.buffers.get(key));
  request(key, fn, args, true);
  return waiting.get(key);
}

// Variants of one sound, seeded apart; pick() returns any that is ready.
export function bank(fn, count, ...extra) {
  const variants = Array.from({ length: count }, (_, i) => [101 + i * 37, ...extra]);
  for (const args of variants) sound(fn, ...args);
  return {
    pick() {
      const start = Math.floor(Math.random() * count);
      for (let k = 0; k < count; k += 1) {
        const found = sound(fn, ...variants[(start + k) % count]);
        if (found) return found;
      }
      return null;
    },
  };
}

function reverb(name) {
  const e = engine;
  let entry = e.reverbs.get(name);
  if (!entry) {
    const preset = ROOMS[name] ?? ROOMS.room;
    const convolver = e.context.createConvolver();
    convolver.normalize = false;
    const channels = impulseResponse(e.context.sampleRate, name.length * 7919, preset);
    const ir = e.context.createBuffer(2, channels[0].length, e.context.sampleRate);
    channels.forEach((data, index) => ir.copyToChannel(data, index));
    convolver.buffer = ir;
    const gain = e.context.createGain();
    gain.gain.value = 0;
    e.reverbIn.connect(convolver).connect(gain).connect(e.bus);
    entry = { convolver, gain };
    e.reverbs.set(name, entry);
  }
  return entry;
}

// Weights per room preset, e.g. { park: 0.3, street: 0.7 }. Unnamed ones fade out.
export function setReverbMix(mix, tau = 0.6) {
  const e = engine;
  if (!e) return;
  const now = e.context.currentTime;
  for (const name of Object.keys(mix)) reverb(name);
  for (const [name, entry] of e.reverbs) {
    entry.gain.gain.setTargetAtTime((mix[name] ?? 0) * 0.55, now, tau);
  }
}

export function setBusLevel(level, tau = 0.5) {
  if (!engine) return;
  engine.bus.gain.setTargetAtTime(level, engine.context.currentTime, tau);
}

export function setListener(x, y, z, fx, fy, fz, ux = 0, uy = 1, uz = 0) {
  const e = engine;
  if (!e) return;
  const l = e.context.listener;
  const t = e.context.currentTime;
  e.listener.x = x; e.listener.y = y; e.listener.z = z;
  if (l.positionX) {
    l.positionX.setTargetAtTime(x, t, 0.02);
    l.positionY.setTargetAtTime(y, t, 0.02);
    l.positionZ.setTargetAtTime(z, t, 0.02);
    l.forwardX.setTargetAtTime(fx, t, 0.02);
    l.forwardY.setTargetAtTime(fy, t, 0.02);
    l.forwardZ.setTargetAtTime(fz, t, 0.02);
    l.upX.setTargetAtTime(ux, t, 0.02);
    l.upY.setTargetAtTime(uy, t, 0.02);
    l.upZ.setTargetAtTime(uz, t, 0.02);
  } else {
    l.setPosition(x, y, z);
    l.setOrientation(fx, fy, fz, ux, uy, uz);
  }
}

// A point in the world that sounds come from. Sources connect to `input`.
// `muffle` (0..1) is an extra lowpass for a wall or closed window between.
export class Emitter {
  // `flat` skips the panner: a bed heard all round, like room tone.
  constructor({ hrtf = true, ref = 2, rolloff = 1, send = 0.25, gain = 1, muffle = 0, flat = false } = {}) {
    const e = soundscapeEngine();
    const c = e.context;
    this.context = c;
    this.input = c.createGain();
    this.air = c.createBiquadFilter();
    this.air.type = 'lowpass';
    this.air.Q.value = 0.5;
    this.wall = c.createBiquadFilter();
    this.wall.type = 'lowpass';
    this.wall.Q.value = 0.5;
    this.panner = c.createPanner();
    this.panner.panningModel = hrtf ? 'HRTF' : 'equalpower';
    this.panner.distanceModel = 'inverse';
    this.panner.refDistance = ref;
    this.panner.rolloffFactor = rolloff;
    this.panner.maxDistance = 10000;
    // The level sits ahead of the reverb send, so a faded source is faded
    // in its reflections too.
    this.input.gain.value = gain;
    this.out = c.createGain();
    this.send = c.createGain();
    this.send.gain.value = send;
    this.input.connect(this.air).connect(this.wall);
    if (flat) this.wall.connect(this.out).connect(e.bus);
    else this.wall.connect(this.panner).connect(this.out).connect(e.bus);
    // Reverb is fed before the panner, so it stays diffuse.
    this.wall.connect(this.send).connect(e.reverbIn);
    this.baseSend = send;
    this.x = 0; this.y = 0; this.z = 0;
    this.setMuffle(muffle, 0);
    this.placed = false;
    this.loops = [];
  }

  at(x, y, z, smooth = 0.03) {
    this.x = x; this.y = y; this.z = z;
    const p = this.panner;
    const t = this.context.currentTime;
    if (!this.placed || !smooth) {
      if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }
      else p.setPosition(x, y, z);
      this.placed = true;
    } else if (p.positionX) {
      p.positionX.setTargetAtTime(x, t, smooth);
      p.positionY.setTargetAtTime(y, t, smooth);
      p.positionZ.setTargetAtTime(z, t, smooth);
    } else p.setPosition(x, y, z);
    const l = engine.listener;
    const d = Math.hypot(x - l.x, y - l.y, z - l.z);
    // Air takes the top off with distance; at 100 m little above 3 kHz is left.
    this.air.frequency.setTargetAtTime(Math.max(900, 20000 / (1 + d / 16)), t, 0.1);
    // The send skips the panner, so it needs the distance loss itself. It
    // falls more slowly than the direct sound: far sources are heard mostly
    // through their reflections.
    const p0 = this.panner;
    const direct = p0.refDistance / (p0.refDistance + p0.rolloffFactor * (Math.max(d, p0.refDistance) - p0.refDistance));
    this.send.gain.setTargetAtTime(this.baseSend * Math.sqrt(direct), t, 0.1);
    return d;
  }

  setMuffle(amount, tau = 0.3) {
    const f = 20000 * Math.pow(0.03, Math.max(0, Math.min(1, amount)));
    this.wall.frequency.setTargetAtTime(f, this.context.currentTime, tau || 0.001);
  }

  level(value, tau = 0.3) {
    this.input.gain.setTargetAtTime(value, this.context.currentTime, tau);
  }

  // A one-shot at an audio time; returns the source so it can be stopped.
  play(audioBuffer, { when = 0, rate = 1, gain = 1, offset = 0 } = {}) {
    if (!audioBuffer) return null;
    const c = this.context;
    const source = c.createBufferSource();
    source.buffer = audioBuffer;
    source.playbackRate.value = rate;
    let node = source;
    if (gain !== 1) {
      const g = c.createGain();
      g.gain.value = gain;
      source.connect(g);
      node = g;
    }
    node.connect(this.input);
    source.start(Math.max(c.currentTime, when), offset);
    return source;
  }

  // A looping bed from a random point in the buffer; fade it with level().
  // Takes a buffer or a promise of one (soundReady); returns a handle whose
  // `rate` can be steered once the loop has started.
  loop(audioBuffer, { rate = 1 } = {}) {
    const handle = { source: null, rate };
    const start = (ready) => {
      if (!ready || this.disposed) return;
      handle.source = this.startLoop(ready, handle.rate);
    };
    if (audioBuffer instanceof Promise) audioBuffer.then(start);
    else start(audioBuffer);
    return handle;
  }

  startLoop(audioBuffer, rate) {
    const source = this.context.createBufferSource();
    source.buffer = audioBuffer;
    source.loop = true;
    source.playbackRate.value = rate;
    source.connect(this.input);
    source.start(this.context.currentTime, Math.random() * audioBuffer.duration);
    this.loops.push(source);
    return source;
  }

  dispose(fade = 0.4) {
    this.disposed = true;
    this.level(0, fade / 4);
    setTimeout(() => {
      for (const source of this.loops) source.stop();
      try { this.out.disconnect(); this.send.disconnect(); this.input.disconnect(); } catch { /* already gone */ }
    }, fade * 1000 + 100);
  }
}

export function audioNow() {
  return engine ? engine.context.currentTime : 0;
}

export function engineRunning() {
  return engine?.context.state === 'running' || engine?.context instanceof OfflineAudioContext;
}
