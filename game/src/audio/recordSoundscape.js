// Renders the soundscape into an OfflineAudioContext while the game runs, for
// scripts/listen.mjs. Headless Chrome never advances a live AudioContext, so
// this steps the offline one in real time and feeds it the live world.

import { pendingSounds, restoreEngine, useEngineOn } from './soundscape.js';
import { stopAmbience, updateAmbience } from './ambience.js';
import { gameDebug } from '../debug.js';

const STEP = 1 / 30;

export async function recordSoundscape(seconds, { sampleRate = 48000, only = null } = {}) {
  const context = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const output = context.createGain();
  output.connect(context.destination);
  gameDebug.soundscapeHold = true;
  stopAmbience();
  useEngineOn(context, output);
    // A day card may open and pause the world; the recording is of the place.
  const tick = () => updateAmbience({ ...gameDebug.soundWorld, dt: STEP, onlyLayers: only, paused: false });
  try {
    // Build the layers and wait for their sounds before time starts.
    tick();
    tick();
    while (pendingSounds()) await new Promise((done) => setTimeout(done, 50));
    tick();
    const started = performance.now();
    for (let t = STEP; t < seconds; t += STEP) {
      context.suspend(t).then(async () => {
        const behind = t * 1000 - (performance.now() - started);
        if (behind > 0) await new Promise((done) => setTimeout(done, behind));
        tick();
        context.resume();
      });
    }
    const rendered = await context.startRendering();
    return [rendered.getChannelData(0), rendered.getChannelData(1)];
  } finally {
    stopAmbience();
    restoreEngine();
    gameDebug.soundscapeHold = false;
  }
}
