#!/usr/bin/env node
// Records the ambient soundscape at fixed places and hours, so a change to
// it can be heard (and measured) without walking there. Headless Chrome does
// not run a live AudioContext, so audio/recordSoundscape.js renders offline. Writes one WAV per
// place and a page to play them, with level and brightness for each.
//
//   node game/scripts/listen.mjs
//   node game/scripts/listen.mjs --only=pond,office --seconds=30
//
// Output is artifacts/listen/index.html. See docs/soundscape.md.
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { ensureGame } from '../../tools/hopper/runner.mjs';

// at: where the physician stands (x, z). walk: hold W for the recording.
const PLACES = [
  { id: 'park-morning', zone: 'central-park', at: [82, 68], yaw: 0.785, hour: 9.5 },
  { id: 'dawn-chorus', zone: 'central-park', at: [20, 20], yaw: 0, hour: 5.6 },
  { id: 'pond', zone: 'central-park', at: [38, 62], yaw: 1.2, hour: 11 },
  { id: 'sheep-meadow', zone: 'central-park', at: [-20, -40], yaw: 0.5, hour: 14 },
  { id: 'fifth-avenue', zone: 'central-park', at: [104, 40], yaw: -0.5, hour: 12 },
  { id: 'walk-gravel', zone: 'central-park', at: [82, 60], yaw: 0.785, hour: 7.2, walk: true },
  { id: 'walk-sidewalk', zone: 'central-park', at: [96, 70], yaw: 0, hour: 7.2, walk: true },
  { id: 'walk-grass', zone: 'central-park', at: [-20, -40], yaw: 0.5, hour: 7.2, walk: true },
  { id: 'park-night', zone: 'central-park', at: [40, 50], yaw: 1.2, hour: 22.5 },
  { id: 'avenue-night', zone: 'central-park', at: [104, 40], yaw: -0.5, hour: 23 },
  { id: 'office', zone: 'consulting-office', at: [1.2, 1.2], yaw: 0, hour: 10 },
  { id: 'waiting-room', zone: 'waiting-room', at: [1.4, 2.2], yaw: 0, hour: 15.95 },
  { id: 'hotel-lobby', zone: 'new-netherland-lobby', at: [0, 2], yaw: 0, hour: 12 },
];

const arg = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const only = arg('only', null)?.split(',');
const seconds = Number(arg('seconds', 20));
// --layers=CityLayer,ParkLayer records only those, for setting levels.
const layers = arg('layers', null)?.split(',') ?? null;
const root = resolve(fileURLToPath(new URL('../..', import.meta.url)), 'artifacts/listen');
const wanted = PLACES.filter((place) => !only || only.includes(place.id));
if (!wanted.length) throw new Error(`No such place. Choose from: ${PLACES.map((place) => place.id).join(', ')}`);
await mkdir(root, { recursive: true });

function wav(left, right, sampleRate) {
  const frames = left.length;
  const data = Buffer.alloc(44 + frames * 4);
  data.write('RIFF', 0); data.writeUInt32LE(36 + frames * 4, 4); data.write('WAVE', 8);
  data.write('fmt ', 12); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(2, 22);
  data.writeUInt32LE(sampleRate, 24); data.writeUInt32LE(sampleRate * 4, 28); data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i += 1) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), 44 + i * 4);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), 46 + i * 4);
  }
  return data;
}

function measure(left, right, sampleRate) {
  let sum = 0, peak = 0, diff = 0, energy = 0;
  for (let i = 0; i < left.length; i += 1) {
    const m = (left[i] + right[i]) / 2;
    sum += m * m;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    // First difference as a cheap brightness measure: its energy against
    // the signal's gives a centroid-like frequency.
    if (i) diff += (m - (left[i - 1] + right[i - 1]) / 2) ** 2;
    energy += m * m;
  }
  const rms = Math.sqrt(sum / left.length);
  const brightness = energy ? (sampleRate / (2 * Math.PI)) * Math.sqrt(diff / energy) : 0;
  let sideSum = 0;
  for (let i = 0; i < left.length; i += 1) sideSum += ((left[i] - right[i]) / 2) ** 2;
  return {
    rmsDb: Math.round(20 * Math.log10(rms + 1e-9) * 10) / 10,
    peakDb: Math.round(20 * Math.log10(peak + 1e-9) * 10) / 10,
    brightnessHz: Math.round(brightness),
    width: Math.round(Math.sqrt(sideSum / left.length) / (rms + 1e-9) * 100) / 100,
  };
}

const server = await ensureGame(5175);
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await context.addInitScript(() => localStorage.setItem('ghosts-game.tuning.v1', JSON.stringify({
  schemaVersion: 6, values: { graphicsQuality: 'quality', pixelRatioCap: 1 },
})));
const page = await context.newPage();
page.setDefaultTimeout(180000);
page.on('pageerror', (error) => console.error('page error:', error.message));

async function ready() {
  await page.waitForFunction(() => window.__game?.stats.boot.complete
    && __game.loadedZone === __game.tuning.zone
    && (__game.stats.parkStream?.idle ?? true));
  await page.locator('.park-intro').waitFor({ state: 'detached' });
}

const results = [];
try {
  for (const place of wanted) {
    const url = new URL(server.url);
    for (const [key, value] of Object.entries({ playtest: 1, seed: 4, zone: place.zone, parkNear: 1 })) url.searchParams.set(key, value);
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await ready();
    await page.mouse.click(5, 5);
    // As in looks.mjs: changing the hour or camera resets the heading a
    // moment later, so both settle before the player is moved.
    await page.evaluate(({ hour }) => {
      __game.set('timeOfDay', hour);
      __game.set('cameraMode', 'shoulder');
    }, place);
    await page.waitForTimeout(800);
    await page.evaluate(async ({ at: [x, z], yaw }) => {
      const { terrainHeight } = await import('/src/world/terrain.js');
      const floor = __game.tuning.zone === 'central-park' ? terrainHeight(x, z) : 0;
      __game.teleport(x, floor + 0.3, z);
      __game.pendingYaw = yaw;
      __game.setLook?.(yaw, 0);
    }, place);
    // Let the teleport land and the street traffic get going.
    await page.waitForTimeout(3000);
    if (place.walk) {
      await page.keyboard.down('KeyW');
    }
    const capture = await page.evaluate(async ({ duration, only }) => {
      const { recordSoundscape } = await import('/src/audio/recordSoundscape.js');
      const [left, right] = await recordSoundscape(duration, { only });
      const l = __game.soundWorld?.listener ?? {};
      return { left: [...left], right: [...right], sampleRate: 48000, at: [l.x, l.y, l.z].map((v) => Math.round(v * 10) / 10) };
    }, { duration: seconds, only: layers });
    if (place.walk) await page.keyboard.up('KeyW');
    if (!capture) { console.log(`${place.id}: no soundscape`); continue; }
    const file = `${place.id}.wav`;
    await writeFile(resolve(root, file), wav(capture.left, capture.right, capture.sampleRate));
    const metrics = measure(capture.left, capture.right, capture.sampleRate);
    results.push({ ...place, file, metrics });
    console.log(place.id.padEnd(14), JSON.stringify({ ...metrics, at: capture.at }));
  }
} finally {
  await browser.close();
  server.stop();
}

await writeFile(resolve(root, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Listen</title>
<style>body{margin:16px;background:#1b1b1b;color:#ddd;font:14px system-ui}td{padding:4px 10px}audio{width:360px}</style>
<p>Headphones. Each recording is the soundscape alone, from the player's ears.</p>
<table>${results.map(({ id, file, hour, metrics }) => `<tr><td>${id}</td><td>${hour}h</td><td><audio controls preload="none" src="${file}?t=${Date.now()}"></audio></td>
<td>${metrics.rmsDb} dB rms</td><td>${metrics.peakDb} dB peak</td><td>${metrics.brightnessHz} Hz</td><td>width ${metrics.width}</td></tr>`).join('\n')}</table>
`);
console.log(resolve(root, 'index.html'));
