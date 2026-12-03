import test from 'node:test';
import assert from 'node:assert/strict';
import * as synth from '../src/audio/synth.js';

// One NaN in a buffer silences everything summed with it, so every sound is
// checked for finite samples that stay in range.
test('every soundscape sound is finite, audible and unclipped', () => {
  const rate = 22050;
  const calls = Object.entries(synth)
    .filter(([name, fn]) => typeof fn === 'function' && name !== 'rng')
    .flatMap(([name, fn]) => (name === 'footstep'
      ? ['setts', 'flagstone', 'rock', 'gravel', 'grass', 'dirt', 'wood', 'marble', 'carpet'].map((surface) => [`${name}:${surface}`, () => fn(rate, 3, surface)])
      : [[name, () => fn(rate, 3)]]));
  for (const [name, make] of calls) {
    const result = make();
    for (const channel of Array.isArray(result) ? result : [result]) {
      let peak = 0;
      for (const sample of channel) {
        assert.ok(Number.isFinite(sample), `${name} has a non-finite sample`);
        peak = Math.max(peak, Math.abs(sample));
      }
      assert.ok(peak > 0.001, `${name} is silent`);
      assert.ok(peak <= 1, `${name} clips`);
    }
  }
});
