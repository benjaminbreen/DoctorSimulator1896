// Builds soundscape buffers off the main thread; synth.js is pure arithmetic.
import * as synth from './synth.js';

self.onmessage = ({ data: { id, fn, args, sampleRate } }) => {
  const result = synth[fn](sampleRate, ...args);
  const channels = Array.isArray(result) ? result : [result];
  self.postMessage({ id, channels }, channels.map((channel) => channel.buffer));
};
