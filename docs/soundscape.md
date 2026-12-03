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
  arithmetic, so up to four workers (`synthWorker.js`) build them off the
  main thread. The long beds (city, street, crowd, wind) are built first, and
  building starts as soon as a zone has loaded, before the first click
  unlocks audio.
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

Current levels at 15 s, after an overall trim of -8 dB in the engine: about
-33 dB RMS at the park's south-east corner by day and -34 on Fifth Avenue.
The player's steps peak around -23 dB against a mix peaking near -15: heard,
not leading.

## What is in it

Outdoors:

- **Street traffic.** Two sources on each street, up and down from the
  nearest point, carrying iron tyres and shod hooves on stone with no
  engines; and on the point of each street nearest you, the near traffic
  itself (cabs and drays passing at a trot, wheels on the setts, a whip now
  and then). Busiest on Fifth Avenue and Central Park South, thin after
  eleven at night. By a street, the birds and leaves drop back under it.
- **Traffic further off.** Cabs and drays passing on streets at least 50 m
  away, beyond the rigs the game drives, so the town has more than a handful
  of vehicles in it.
- **A crowd's talk.** Where there are people within 30 m, a murmur from
  three of them spread through the nearest dozen, mostly heard through the
  reverb; louder with more people and louder by the street. Each loop is
  eighteen talkers per ear, a few near and most blurred by distance.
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
- **Footsteps.** The player's land on the avatar's heel strikes: heel, then
  the ball of the foot, sometimes a scuff. They change with the ground:
  granite setts in the carriageway, flagstones on the walks and the plaza
  (both a short snap with grit crunching under the sole, and no tuned ringing,
  which made stone sound like cork), gravel on the park paths, bare earth
  at the Pond's edge, rock on the outcrops, grass elsewhere; wood and marble
  indoors. The material comes from `constructedMaterialAt` in
  `world/constructedSurfaces.js`. The nearest eight passers-by have their own.
- **The player's body.** A grunt and a brush of the coat on a jump; both
  feet and the body's weight on a landing from a real drop; breathing that
  builds while running and takes a while to settle after.
- **Voices.** Whoever the announcement panel shows speaking (a driver's
  warning, an officer, a newsboy, a cry for a doctor) is heard from where
  they stand. The sound is generated from the line's letters by a small
  formant synthesizer: it has the rhythm, stress and pitch of the words, but
  it is not intelligible speech. It is kept quiet and a little muffled so it
  sits in the street. The words are on screen.
- **Things hitting things.** A thrown object leaving the hand and landing
  (fruit, paper, a pane of glass, a person), and the street's crashes: a
  cart broken up, two rigs locked together, someone struck.

Indoors:

- Voices and thrown objects, as outdoors.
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
- Voices are speech-like but not words. Real speech would need recordings
  of actors; period street recordings do not exist.

## Recordings

A list of candidate recordings (all with licences that allow shipping them)
was gathered in November 2026: horses on cobbles from a 1930s–40s film
library (craigsmith, CC0), eastern US birds from xeno-canto via Wikimedia
Commons, clocks, sheep, ducks and night insects. None has been downloaded.
If any are added, they replace the matching `synth.js` source, keep the same
emitters, and are credited in [credits.md](credits.md).
