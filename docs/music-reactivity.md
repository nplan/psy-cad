# Music reactivity: club lighting research and the Club style

Psy-CAD has two reactivity styles. **Mood** (the default) moves colour and glow slowly with the feel of the music. **Club** behaves like a lighting desk in a hazy room. This page records the research behind Club and how it maps to code.

## The reference

A short clip from a hazy club, about 125–130 BPM house in steady drop energy:

- One wash lights the whole scene. On every kick it flips, almost binary, between deep navy and bright saturated cyan.
- The dark state is not black. The room stays navy, with a few dim red practical lights visible.
- Haze makes the air itself glow when the wash is on.
- The camera does a slow, perfectly smooth push-in and ignores the music.

The contrast between a calm camera and hard light is what gives the clip its feel. Psy-CAD already has the calm camera.

## How club lighting follows music

### Tools

| Tool | What drives the light |
| --- | --- |
| SoundSwitch Autoloops | The beatgrid. Looks change palette and pattern every 8, 16, 32 or 64 bars. |
| Rekordbox Lighting | Phrase analysis of the track: Intro, Up, Chorus, Down, Outro. |
| MaestroDMX | Live energy, mapped to dimmer, movement and colour intensity. |

The first two know the track in advance. Psy-CAD hears live audio, so it works like the third, but borrows bar-based palette changes and phrase sections from the others.

### What a lighting operator does by hand

| Section | Light |
| --- | --- |
| Intro | Low wash, slow drift. |
| Groove | One cohesive pair of colours, with a punchy pulse locked to the kick. |
| Breakdown | Fast dim to about 15%, deep blue or navy, calm or frozen. |
| Riser / build | Intensity climbs. Pulse or strobe rate ramps from about 2 to 12 Hz. |
| Pre-drop blackout | A short dip right before beat 1. |
| Drop | Full burst on beat 1, two saturated contrasting colours (navy and cyan, cyan and amber). Strobes are restrained and kept for drops. |

## How the Club style works

`src/club.js` holds the engine. `src/main.js` applies its output.

### Kicks

The mood engine's beat clock follows all onsets, and on house music it can lock to the off-beats: it read 157–178 BPM on the 128 BPM test track. Club therefore has its own kick tracker. The audio worklet adds a low band (two poles at 150 Hz), and `KickTracker` looks for sharp rises that are strong next to recent kicks and next to the whole mix. These hits decide the sections. They do not decide the tempo: on loud masters the bass leaves no gap between kicks, and counting hits there reads a wrong BPM.

### Tempo and beat

`src/pulse.js` (`PulseTracker`) finds the tempo from onsets in three bands (sub, mid, high):

- **Tempo.** A running autocorrelation with a 12 s memory is summed over the first 8 beats of every tempo from 70 to 162 BPM. Faster music is read at half time. The first lock needs the same tempo in 6 checks, 0.25 s apart.
- **Beat.** The recent onsets are folded over one beat. The peak gives the exact position. The sub decides which half of the beat is the kick, because a loud off-beat hat can be the strongest onset in the mix.
- **Holding.** Tempo and beat run on through breakdowns. While the sub is thin, the beat cannot move to another place. Another tempo takes over only after it has been clearly stronger for 5 s, so a new song needs about 10 to 20 s. The tempo is dropped after 8 s of silence.

Once the pulse is locked, the wash fires on that beat grid. Until then it fires on the detected kicks. *Coast* next to the BPM means the tempo is remembered, not heard: it comes on after 4 bars without a low-end hit and goes off once hits have run for 2 bars.

### Sections

| Section | Detected by | Light |
| --- | --- | --- |
| intro | No steady kick yet, or silence | Low wash, half-strength pulses |
| groove | A bar of steady kicks | Full flips between the dark and bright state |
| breakdown | No low-end hit for 2.2 beats | Blue wash at 15–25% of the drop's peak, no pulses |
| build | Energy above 2.5 kHz climbs during a break, or highs and level climb together over a groove | Light and haze rise steadily |
| blackout | Level falls 10 dB below its recent average during a build | Near-dark, but not zero |
| drop | The first kick after a blackout, or after a long enough break | Burst on beat 1, the next palette pair, full flips |

A drop relaxes into a groove after 16 bars. A gap shorter than about 6 beats is treated as a fill, not a drop.

### Wash and palette pairs

The wash reaches full brightness within about two frames, holds for 30% of a beat, then decays fast enough to return to the dark state before the next kick. It never falls below 0.08, and the dark state is lit enough to keep the dark colour readable. The bright state keeps enough contrast to read the lines. The pairs are Navy / Cyan (first, from the clip), Violet / Hot Pink, Deep Red / Amber, Deep Teal / Electric Mint and Cobalt / Magenta. The pair changes on every drop and every 16 bars (64 beats). In most dark states the vias are a dim red, standing in for the practical lights.

These pairs deliberately leave Mood's indigo-to-pink arc. With a fixed theme selected, the theme's colours are the bright state and navy is the dark one.

### Haze and the black background

A real room has haze everywhere. Psy-CAD's background must stay pure black, so the haze is a very wide blur of the lit lines and nothing else: there is no ambient fill. Air near lit copper glows on the kick, space with no light near it stays black, and the lines stay sharp because the blur is added around them. The blur passes run only in Club style. Dense or text-heavy worlds get less light and haze at full wash (`CLUB_LIGHT` in `src/main.js`), so their lines stay readable.

### Comfort

- Whole-scene flips are limited to 3 per second at any tempo.
- *Drop strobe* defaults to 0.20 and runs only in the first bar of a drop and on the last beat of every fourth bar. It pulses twice per beat, or four times above 0.5. That is faster than 3 flashes per second, so set it to Off for photosensitive viewers.
- The 2 to 12 Hz strobe ramp that operators use in builds is left out on purpose. Builds rise smoothly instead.
- *Club wash depth* turns the flips down to a steady light.
- With `prefers-reduced-motion: reduce`, the strobe is off, the flips are shallow and slow, and the blackout is a soft dip.

### Flight

Speed, sway, bank, field of view and the camera path never read the audio, in either style. `tools/inspect.mjs --compare` checks this at every 60 Hz step.

## Settings

| Key | Panel label | Values | Default |
| --- | --- | --- | --- |
| `reactivityStyle` (URL alias `musicStyle`) | Reactivity | `mood`, `club` | `mood` |
| `clubWash` | Club wash depth | 0–1 | 1 |
| `clubStrobe` | Drop strobe | 0–1 | 0.2 |

## Known limits

- Everything is detected live, so a build is recognised a moment after it starts.
- Bars are counted from the first locked kick or the last drop. They are not true downbeats.
- A kick roll inside a build can trigger the drop early.
- Music without a clear kick stays in the intro look.
- The tempo and beat tracker was tuned on six real tracks (house, techno, melodic, indie dance, hip-hop) and two synthetic ones. The section thresholds have had less tuning: in a sparse intro, a few bass notes can still read as a short groove or drop.
- In a section without a kick, joining the music mid-way can put the beat on the off-beat until the kick returns.

## Checking it

```bash
node tools/test-club.mjs            # seconds; add --trace for a timeline
node src/build.mjs
node tools/inspect.mjs --param reactivityStyle=club --audio synthetic:bpm=128,key=A,mode=minor,energy=0.85,structure=club --seconds 16 --fps 1
```
