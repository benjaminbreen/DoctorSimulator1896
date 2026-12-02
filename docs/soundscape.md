# Soundscape

The ambient sound of the park, the streets and the rooms. It is directional:
every sound comes from a place in the world, gets quieter and duller with
distance, and is reverberated by the space it is in.

Every sound is generated in code (`game/src/audio/synth.js`). No recordings
are used, because field recordings of horses and streets almost always have a
motor car, an aircraft or modern speech in them. Recordings could replace
some of the generated sounds later; see the last section.

## Files

- `audio/synth.js` — the sounds themselves, as plain sample arrays. Pure
  arithmetic, so a worker (`synthWorker.js`) builds them off the main thread.
- `audio/soundscape.js` — the engine: listener, emitters (HRTF panning, air
  absorption, a muffle filter for walls and glass), and the room reverbs.
- `audio/ambience.js` — what plays where, as layers per zone. Times of day,
  levels and frequencies are set here.
- `scene/Soundscape.jsx` — hands the engine one snapshot of the world a frame.
- `audio/recordSoundscape.js` — renders offline, for the listening script.

The volume is the "Surroundings" slider in Settings. A day card or the pause
dips the soundscape; a consultation sets it back a little. Dane Hall has none,
because the lecture plays its own recording.

## Listening

```sh
node game/scripts/listen.mjs
node game/scripts/listen.mjs --only=pond,office --seconds=30
node game/scripts/listen.mjs --only=fifth-avenue --layers=TrafficLayer
```

It records each place to `artifacts/listen/*.wav` and writes
`artifacts/listen/index.html` to play them, with level and brightness for
each. Use headphones: the panning is binaural. `--layers` records one layer
alone, which is how the levels were set. Headless Chrome does not advance a
live AudioContext, so the script renders offline in step with the running
game.

Current levels at 20 s: about -28 dB RMS in the park by day, -32 at night,
-39 in the office.

## What is in it

Outdoors:

- **Street traffic.** Two sources on each street, up and down from the
  nearest point, carrying iron tyres and shod hooves on stone with no
  engines. Busiest on Fifth Avenue and Central Park South, thin after
  eleven at night.
- **The carriages the game drives.** Each rig has hooves on granite setts (a
  four-beat walk, or a two-beat trot whose diagonal pairs land a few
  milliseconds apart), wheels rumbling over the sett joints, harness
  jingle, and a snort or a shifted hoof while standing. The horsecar knocks
  over rail joints about every 9 m. The motor wagon is a single-cylinder beat.
- **Trees.** The five nearest trees rustle with a gust that crosses the park
  from the south-west at about 9 m/s, so the trees upwind answer first.
- **Birds** perch in those trees and sing in runs: robins and mourning doves
  in the park; house sparrows and rock pigeons on the streets. A dawn chorus
  from about 4:30 to 7; nothing after 20:30.
- **The Pond.** Water lapping at the nearest shore, and mallards.
- **Sheep** on their green, now and then answering each other.
- **Night.** A few field crickets in the grass near the player, and green
  frogs at the Pond.
- **A steam train on an elevated line**, far to the east, every few minutes.
- **Footsteps.** The player's land on the avatar's heel strikes, and change
  with the ground: stone on streets and the plaza, gravel on park paths,
  grass elsewhere. The nearest six passers-by have their own.

Indoors:

- The street through each window, muffled by the glass, and now and then a
  cab going by below. Sparrows on the sill by day.
- A clock that is really in the room ticks and strikes the hour (the waiting
  room and the hotel lobby have one; the office does not).
- In the office and waiting room, a housefly comes in now and then on a
  June day, wanders, lands, and leaves.
- Room reverb per room, wood floors in the practice and the lab, marble in
  the lobbies.

## Historical choices to check

These are assumptions in the sound, not verified facts.

- Fifth Avenue and the side streets are paved with granite setts, as the
  textures show. Some of Fifth Avenue may have been asphalt by 1896, which
  would make hooves duller and wheels quieter.
- The elevated railway east of the park ran steam dummy engines in 1896
  (electrified around 1902–03). Its distance and frequency are guesses.
- Field crickets are sparse in mid-June; katydids are left out because they
  start later in summer. Green frogs at the Pond.
- House sparrows and rock pigeons as the street birds; robins, mourning
  doves and sparrows in the park. Starlings were released in Central Park in
  1890–91 and could be added.
- No vendors' cries, newsboys or crowd voices: generated speech would sound
  false, and period recordings do not exist.

## Recordings

A list of candidate recordings (all with licences that allow shipping them)
was gathered in November 2026: horses on cobbles from a 1930s–40s film
library (craigsmith, CC0), eastern US birds from xeno-canto via Wikimedia
Commons, clocks, sheep, ducks and night insects. None has been downloaded.
If any are added, they replace the matching `synth.js` source, keep the same
emitters, and are credited in [credits.md](credits.md).
