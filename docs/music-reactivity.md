# Music reactivity for Psy-CAD

Psy-CAD should keep the camera on its own clock. Music should drive glow, brightness, line intensity, and a slowly drifting color scheme. This note is the research behind that split, and `demo/music-reactivity/` is a side-by-side of the mappings. Nothing here changes the v2 visualizer or the v3 branch.

The demo is a static page at `/demo/music-reactivity/`. `node demo/music-reactivity/selftest.js` checks the feature math without a browser. The page's **Self-check** button runs the same key, tempo, mood, and color checks on a rendered excerpt of the built-in loop.

Cloudflare Pages for this repo publishes the `public/` directory. The project build copies the root `index.html` into `public/`, and, when a `demo/` directory is present, copies that into `public/demo/` as well. Branches without a demo keep the previous output: just `index.html`, plus anything they already keep under `public/`.

## What to ship

Keep rigid motion where it is now: idle drift, idle sway, the slow orbit. Stop multiplying those integrators by loudness or by the beat. In `src/main.js`, `update()` currently folds bass into zoom, energy into pan rate and orbit rate, and the beat into focus jumps (`beatZoom`, `beatJump`) and into a zoom punch. Those couplings are the part to remove. Hue, exposure, bloom, and line intensity stay in the audio path.

Use the analyser Psy-CAD already has. `src/audio.js` runs an AudioWorklet at a 128-sample hop with a 3-band filter bank, a 256-point flux FFT, an adaptive median onset detector, and a tempo lock. File playback is already read on the speaker clock (`currentTime` minus output latency). Extend that packet. Do not add a second engine, and do not pull in Essentia.js.

Drive only these quantities:

| Target | Source | Smoothing | Range |
| --- | --- | --- | --- |
| Line intensity, bloom | A-weighted or streaming K-weighted level | Attack 30 ms, release 280 ms, then a 5 s p10–p90 normalizer | About ±22% around a visible floor. Floor stays on in silence. |
| Per-band line weight | 8 log bands, 40 Hz–16 kHz | Attack 20 ms, release 180 ms, same normalizer per band | ±20% around 1. Never off. |
| Base hue | Key, circle of fifths, 30° per step | Critically damped spring, ω = 0.22 rad/s | Sticky. A modulation should take several seconds. |
| Minor | Same key estimate | Same spring | −14° and chroma −0.015. Still vivid. |
| Valence nudge | Linear mood below | Spring ω = 0.28 rad/s on the hue | ±12° toward pink when valence is high, toward indigo when it is low. |
| Arousal | Same mood vector | Same spring | OKLCH chroma 0.11–0.17, and the glow amount. Not camera speed. |
| Centroid | Absolute Hz, log-mapped 180–4500 Hz | Release ~300 ms | At most ±8° cooler when the spectrum is bright. A trim, not a second palette. |
| Optional beat halo | Onset, rate-capped | Attack 12 ms, release 220 ms, minimum gap 450 ms | +0.06 bloom. No zoom, no full-frame white. |

Background OKLab lightness stays inside 0.15–0.22 and may move only with the palette spring. A kick must not lift the whole frame. Any full-frame step that does happen should stay under an 8% relative-luminance change and under 2 Hz, which keeps it below the WCAG 2.3.1 general flash threshold (10% paired changes, more than three a second, over a large area). Prefer lighting traces over lighting the background. Do not pulse saturated full-frame red.

Silence eases back to a resting joyful palette (valence about 0.74, arousal about 0.32) over the same spring, so a gap in the music does not drop the picture into grey.

The mood vector itself is a small explicit formula, not a network, so a future preset author can read it:

```
arousal = 0.28·loudN + 0.22·onsetN + 0.28·tempoN + 0.22·fluxN
valence = 0.42·mode + 0.22·clarityN + 0.16·(1 − flatness)
        + 0.20·(0.35 + 0.65·centroidN) − 0.18·max(0, onsetN − 0.65)
```

`loudN` and `fluxN` are percentile-normalized, because gain is arbitrary. `centroidN` is absolute log-Hz, because brightness is not arbitrary. `tempoN` maps 70–170 BPM onto 0–1. `onsetN` maps 0–5 onsets/second onto 0–1. `mode` is 1 for major and 0 for minor. `clarityN` is the gap between the best Krumhansl–Kessler correlation and the runner-up, divided by 0.18. This follows the split in Eerola, Lartillot, and Toiviainen (ISMIR 2009): activity tracks tempo, energy, and event density; valence tracks mode and tonal clarity. It will be wrong on some songs. It only has to move a palette slowly in a sensible direction.

Hue lives on a joyful arc, 258° (electric indigo) to 342° (hot pink), in OKLCH. Low valence walks toward indigo. It does not walk toward olive or brown. Chroma has a floor of 0.11, so the field never goes grey. Crossfade in OKLab (which is what OKLCH already is, in polar form). Do not lerp sRGB and do not spin HSV hue at audio rate.

That is the whole recipe. The demo isolates each term so you can see it. Psy-CAD should sum them with the caps above, and should ignore the raw-band mode except as a warning.

## What Psy-CAD does today

The worklet is in good shape for a calm visualizer. Three bands with one-pole smoothing, half-wave spectral flux, a median onset threshold, and a predicted beat phase are the right primitives. The file path already compensates for output latency, which is the correct default for sync. Anticipation, below, is a small optional lead on top of that, not a replacement.

The mapping is the part that fights the brief. Energy and the beat currently change zoom, pan, orbit, sway, and which part of the board is in frame. Those should be functions of `idleMotion` and `idleSpeed` only. `bassReact`, `midReact`, and `highReact` should scale intensity, not the camera. `beatPunch` can stay if it is redefined as the small bloom halo above. `beatZoom` and `beatJump` should go to zero and stay out of the integrator.

## Feature extraction

All of these can run next to the existing hop. A 2048- or 4096-point FFT on the main thread, once a frame, is enough for centroid, chroma, and flatness. The worklet should keep owning onsets and tempo, because those want a steady hop and the audio clock.

### RMS and loudness

RMS is `sqrt(mean(x²))` over the hop, reported in dBFS as `20·log10(rms)`. It is cheap and it is not loudness. A 100 Hz sine and a 2 kHz sine with the same RMS are not equally loud.

A-weighting (IEC 61672) is a fixed curve on the spectrum, 0 dB at 1 kHz, about −19 dB at 100 Hz, and a gentle rise through 2–4 kHz. The demo applies it per bin to the power spectrum and shows the result as **A-weight**. That is the right live meter when the only spectrum you have is a sliding FFT window.

Real program loudness is ITU-R BS.1770, the K-weighting behind LUFS. Two biquads: a +4 dB high shelf near 1.7 kHz, then a high-pass near 38 Hz. Momentary loudness is a 400 ms mean square of that signal, with the −0.691 dB offset; EBU R 128 / Tech 3341 adds gating. The coefficients are in `designKWeight()` and checked by the self-test: a 0 dBFS 1 kHz sine lands near −3.3 LUFS, and 30 Hz is pulled down by about 9 dB.

Do not run those biquads from a cold state on an 85 ms analyser window. The 38 Hz high-pass has not settled, and bass disappears. Run them as streaming state inside the worklet, on each new hop, and post the mean square. The demo deliberately does not pretend its short-window A-weight number is LUFS. The label says A-weight.

Use the smoothed level for glow. Do not use raw RMS.

### Band energies

Log-spaced bands match hearing better than linear FFT bins. Mel, Bark, and ERB filterbanks (Slaney, Zwicker, Glasberg & Moore) are the careful versions. Eight log bands from 40 Hz to 16 kHz are enough for line weight. MilkDrop and projectM collapse even further, to bass / mid / treble, then expose both the instant value and a damped one (`bass` vs `bass_att` in Ryan Geiss's preset guide). The damped value is what good presets actually animate.

Resolume's parameter FFT is the same idea with a Gain and a Fall time, and a choice of low, mid, high, or a slice of the spectrum ([parameter animation](https://resolume.com/support/en/parameter-animation)). Resolume 7.29 (November 2026) added Lin, Log, and Mel bandings, plus spectral flux, centroid, and flatness in Wire. The practice is converging on a small set of named features rather than a raw 512-bin paint.

Naive mapping, and the failure mode the left half of the demo exists to show: convert band power with a fixed dB window and send it straight to opacity. Hat transients then tick the picture at the frame rate. It is not a seizure risk if the moving area is a few traces and the background holds still, but it looks nervous and it depends on the file's gain. Ship the damped, normalized version. Keep the raw one out of the default preset.

### Spectral centroid

Centroid is the first moment of the magnitude spectrum, `Σ f·|X| / Σ |X|`. Grey and Gordon (JASA 1978) tied it to the perceptual brightness of a timbre. Peeters' CUIDADO set (IRCAM, 2004) is the usual cookbook definition. Meyda documents it the same way.

Map log-Hz, not raw Hz. The demo uses 180 Hz → amber (about 26°) and 4500 Hz → ice, over a swing of about 80° when that mode is isolated. Absolute Hz, not a percentile: a bass-heavy track should stay warm even if it is the only thing playing. If you percentile-normalize centroid, every track spends time at both ends and the mapping stops meaning brightness.

In the combined recipe this is a ±8° trim on the key hue. Stacking a full centroid palette on top of a full mood palette makes the color feel random.

### Spectral flux and onsets

Half-wave flux is `Σ max(0, |X| − |Xprev|)` over bins, optionally divided by the sum of magnitudes so a loud file does not automatically count as busier. Positive differences only, so a decaying note does not count as an onset. That is the standard spectral-flux detector in Bello, Daudet, Abdallah, Duxbury, Davies, and Sandler, "A Tutorial on Onset Detection in Music Signals" (IEEE Transactions on Speech and Audio Processing, 2005).

The threshold should be adaptive. A median over the last half-second or so, times about 1.5, plus a small absolute floor, ignores vibrato and room noise better than a fixed threshold. SuperFlux (Böck and Widmer, DAFx 2013) max-filters across frequency first, which rejects vibrato false triggers. Worth it if vocal music false-triggers the halo. Not required for electronic material with obvious drums. Psy-CAD's worklet already does the median version. Keep it.

Debounce at about 90 ms so one transient is one onset. The demo's beat mode then applies a second, stricter gap (default 450 ms, knob up to 3 Hz) before anything is allowed to reach the picture.

### Beat tracking and tempo

An onset envelope autocorrelated over about 8 seconds, lags between 70 and 180 BPM, is the simple estimator from Ellis, "Beat Tracking by Dynamic Programming" (Journal of New Music Research, 2007), minus the dynamic-programming backtrack. Scheirer (JASA 1998) and Klapuri, Eronen, and Astola (IEEE TASLP 2006) are the fuller resonator and accent-filter versions. Psy-CAD's existing tempo lock is already in this family and it has a phase, which is more useful than BPM alone.

Use BPM as a mood feature (`tempoN`) and, if you keep a halo, as a phase to sit on once confidence is high. Do not use BPM as a camera speed. A tempo lock that suddenly doubles the orbit rate is the "fast forward" bug already fixed once in the v2 motion work. Do not reintroduce it through the music.

A small prior toward 108–120 BPM breaks the octave tie (60 vs 120) without dragging a clear 140 BPM estimate off its peak. The self-test's impulse train at 120 BPM locks between 110 and 130. On the demo loop it reports about 109 against a true 108.

### Chroma, key, and mode

Pitch-class profile: fold the spectrum into 12 semitone bins (Fujishima, ICMC 1999). HPCP (Gómez, PhD 2006) is the refined version, with harmonic tuning and a sinusoid window. A 4096-point FFT is coarse below about 100 Hz (bin width is `sr/4096`, about 12 Hz at 48 kHz), which is fine if you simply do not ask chroma to look down there.

Ignore bins under about 200 Hz. A kick sweep from 150 Hz down to 50 Hz walks through every bass pitch class and flattens the profile. The demo's first key tests failed this way (A major was read as C♯ minor) until chroma was limited to 200–3500 Hz. Melody and chord partials live above that. The kick still drives flux and the low bands.

Correlate the leaked chroma (time constant about 2.2 s) with the Krumhansl–Kessler probe-tone profiles (Krumhansl and Kessler, Psychological Review, 1982; the tables in Krumhansl, *Cognitive Foundations of Musical Pitch*, 1990). Twelve tonics times major and minor. Pearson correlation, not a raw dot product. Clarity is the gap between the best correlation and the second best. Hold the previous key when clarity is under about 0.035 so a noisy bar does not spin the hue.

On the bundled loop this settles on A major, then A minor, with clarity around 0.10 and 0.22. That is a real mode change, not a relabeling of noise. It will miss ambiguous progressions (Am–F–C–G is also C major). Holding the key until the margin is clear is the mitigation. The hue spring hides the rest.

### Harmonic versus percussive

Fitzgerald, "Harmonic/Percussive Separation using Median Filtering" (DAFx 2010), median-filters a spectrogram across time (harmonic) and across frequency (percussive). Ono, Miyamoto, Le Roux, Kameoka, and Sagayama (EUSIPCO 2008) diffuse the spectrogram the same way. The full mask is worth it when you want drums to hit a halo and the harmony to own the color, independently.

The demo does not do the full 2D mask. It shows a cheap horizontal-median proxy over nine frames of log-band energy: stable bands count as harmonic, the residual counts as percussive. The bundled loop sits around 0.85–0.92, which is "clearly tonal." That meter is there so the feature is visible. Psy-CAD does not need HPSS for the recipe above. Chroma already carries the harmony, and flux already carries the hits. Add Fitzgerald later only if a drum loop and a pad at the same time need to steer different uniforms.

### Spectral flatness

Wiener entropy: geometric mean of the power spectrum over the arithmetic mean (MPEG-7 AudioSpectrumFlatness; the idea is in Johnston, IEEE JSAC 1988). Near 0 is a tone. Near 1 is noise. The self-test reads about 0.00 on a sine and about 0.57 on white noise.

Flatness is a small valence penalty in the formula (noisy and harsh pulls down a little). It should not desaturate the picture on its own. A floor on chroma already prevents that.

### Dynamic range

EBU Tech 3342 loudness range is the difference between the 10th and 95th percentiles of short-term loudness, after gating, over the whole program. A live visualizer can keep the last 8 seconds of A-weighted level and report p95 − p10. The demo does. It is a diagnostic, not a color input. A crushed mix and a wide one can share a mood. Do not map range to flicker.

## Mapping and smoothing

### Attack and release

One pole, different time constants:

```
tau = input > level ? attack : release
level += (input - level) · (1 − exp(−dt / tau))
```

This is the envelope follower behind every serious visualizer. MilkDrop's `bass_att` is this. Resolume's Fall is the release. TouchDesigner's Lag CHOP is this, with separate up and down times, and it can also clamp slope and acceleration ([Lag CHOP](https://docs.derivative.ca/Lag_CHOP)). Synesthesia exposes the same split as uniforms that are already smoothed: `syn_BassLevel`, `syn_Level`, `syn_OnBeat`, `syn_Hits`, `syn_BPMConfidence`, rather than a raw FFT bin (see the 1.19 changelog, which ships `syn_BassLevel` on OSC).

Defaults that read as calm: attack 20–40 ms (the hit is visible), release 180–320 ms (the decay is a breath, not a blink). The raw mode in the demo is the identical signal with both time constants at zero.

### Critically damped springs

A second-order spring with damping ratio 1 has no overshoot and no ringing. Closed form, so a skipped frame cannot explode:

```
a = x − target
b = v + ω·a
e = exp(−ω·dt)
x = target + (a + b·dt)·e
v = (b − ω·(a + b·dt))·e
```

Use it for hue, chroma, and background lightness. ω = 0.28 rad/s reaches most of the way in about ten to twelve seconds. ω = 0.22 for the key, which should be stickier than the mood nudge. Do not use a spring for the 30 ms loudness attack. Springs are for things a person should read as weather.

Hue has to be sprung as a point on a circle (`sin θ`, `cos θ`), or a wrap from 350° to 10° takes the long way around.

### Adaptive normalization

A fixed dB window is wrong as soon as someone plays a quiet file or a mastered one. Two robust versions:

- **Slow peak.** `peak = max(x, peak·decay)`. MilkDrop's band values are "1.0 is normal" because of a long-term average of this kind. Simple, and a sudden drop in level leaves you pinned until the peak decays.
- **Running percentiles.** Keep a few seconds of the feature and map p10–p90 onto 0–1. A 5 second window is a good default. If p90 − p10 is under about 1.2 dB, the window is silence or a steady tone: output 0 instead of amplifying noise.

Percentile-normalize loudness and flux. Do not percentile-normalize centroid, pitch class, or BPM.

TouchDesigner practice is the same pipeline said out loud: analyse, math-rescale, lag, then a single null that every scene reads. One bus. Not a private FFT inside each material.

### Beat-locked versus continuous

Continuous modulation is the right tool for glow and for color. The value tracks the music and the envelope hides the frame-to-frame noise.

Beat-locked modulation is a trigger on a grid, then a decay. It is the right tool for a discrete event: a soft halo on the downbeat, a single extra glint on a pad. It is the wrong tool for the camera and for hue. Quantizing hue to beats flashes the palette.

If confidence in the tempo is high, you may emit the halo from the predicted phase instead of the raw onset, which feels more even. Keep the rate cap either way. If confidence is low, follow onsets and accept that some bars will be quieter.

### Rate limits, flicker, and photosensitivity

WCAG 2.2 success criterion 2.3.1 (Level A), [Three Flashes or Below Threshold](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html): nothing flashes more than three times in any one second, unless the flash is below the general flash and red flash thresholds. The general threshold is a pair of opposing changes in relative luminance of 10% or more, where the darker image is below 0.8, covering more than 25% of a 10° field (on the order of a 341×256 rectangle at 1024×768). The red flash threshold is stricter and cares about saturated red. ITU-R BT.1702 and the Harding test are the broadcast version of the same limit. Ofcom still uses that test for television.

Practical rules for this project:

- No full-frame luminance step faster than 2 Hz.
- No full-frame step larger than about 8% relative luminance, so a mistake is still under the 10% threshold.
- No saturated red filling the background and then inverting.
- Trace-level modulation can be quicker, because the area is far under 25% of the field. Still cap it. Eight hertz of line flicker is the naive demo, and it already looks bad. The shipped release of 180–280 ms cannot strobe.
- `prefers-reduced-motion` should slow the idle spin and disable the halo. The demo does this.

The left half of the demo flickers on purpose, and only in the strokes. Its background lightness moves by at most 0.025 in OKLab L.

### Anticipation

A 30 ms attack cannot start before the speaker cone moves unless analysis leads playback. For a file or a generated loop, split the graph: analyser on the dry signal, speakers after a 40 ms delay. The glow begins as the transient arrives. The demo's lookahead slider is that delay, 0–120 ms, default 40.

Psy-CAD already delays the *read* of file analysis to match the speakers. That is correct for sync. A calm 280 ms release hides 40 ms of lead, so anticipation is optional polish, not a requirement. Do not delay the picture on microphone or tab audio. Those streams are already late relative to the room, and adding delay makes them later. The worklet comment in `src/audio.js` already says this. Keep that policy.

## Mood to color

### Valence and arousal

Russell's circumplex (Journal of Personality and Social Psychology, 1980) places affect on two axes: valence, unpleasant to pleasant, and arousal, calm to excited. Thayer's energy/tension plane is the same picture with different names. Listeners can rate music this way, and the two axes are close to independent, which is why they make good visual knobs: one for hue, one for intensity, without them fighting.

Eerola, Lartillot, and Toiviainen (ISMIR 2009) predicted valence, activity, and tension from audio on film-music excerpts. With partial least squares they reached R² about 0.70, 0.77, and 0.71, higher after a transform. Activity followed energy, tempo, and pulse clarity. Valence followed mode, dissonance, and timbre more than tempo. Yang and Chen's survey (ACM TIST 2012) is the map of that literature. The linear formula in the recommendation is a hand-written version of that split, not a refit of their coefficients. Treat it as a prior.

Spotify's audio features were the popular packaging of the same ideas: energy, valence, tempo, key, mode, loudness. Energy was described as intensity and activity, built from loudness, timbre, onset rate, and general entropy. Valence was "musical positiveness." Key was a pitch class, mode was major or minor. Those are track-level numbers from The Echo Nest analyser (Jehan, *Creating Music by Listening*, PhD 2005), not a live stream. They are a design reference for which scalars are worth showing. They are not a runtime. Spotify [closed these endpoints to new apps on 27 November 2024](https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api).

The demo draws both the linear estimate (pink dot) and the network estimate (cyan dot) on the circumplex. The words on that plot are tender / sunny / calm / lively. The axis is still valence and arousal. The vocabulary stays on the joyful side because that is what the palette is allowed to do.

### Key to color

Scriabin's clavier à lumières (Prometheus, 1910) assigns a color to each pitch class, stepping around the circle of fifths: C red, G orange, D yellow, A green, E sky blue, and on around to F deep red. It is not a uniform hue wheel (E♭ was "steely"), but the topology is right. Keys a fifth apart should be a small color step. Keys a tritone apart can be far apart.

Map pitch class through the circle of fifths, 30° of hue per step. C = 0°, G = 30°, D = 60°, …, F♯ = 180°, F = 330°. Chromatic adjacency (C next to C♯) puts unrelated keys on neighboring colors and related keys on opposite sides of the wheel. Do not do that.

Major: a few degrees warmer, chroma 0.16, lightness slightly up. Minor: −14° (the demo knob defaults to 16°), chroma down by about 0.03, but not below the chroma floor. Minor should read as electric violet or cooler ice, not as a dimmed major. Psy-CAD's minor is still a neon minor.

### Centroid to temperature

Low centroid, warm (amber, deep magenta). High centroid, cool (cyan, ice). This matches the brightness literature and it matches what the ear does with a muted pad versus an open hat. Isolated, the demo gives it the whole hue. Combined, it is the ±8° trim. Release around 300 ms when it is the whole effect, so a kick can warm the frame without frame-rate shimmer. The demo default for that isolated mode is 180 ms, slightly faster, so the warm/cool breath is visible on this particular loop. Ship the slower one.

### Energy to saturation and value

Arousal, not raw RMS, should own chroma. Raw RMS flickers. Arousal is already smoothed and it already includes tempo and onsets, so a fast bright tune runs richer and a slow one runs softer without going pale. OKLCH chroma 0.11–0.17 is inside gamut for the hues on the joyful arc if you reduce chroma when a conversion clips, which `oklchToRgb` does. Lightness of the strokes can rise a little with arousal (about 0.68 to 0.78). Lightness of the field must not.

### OKLCH

sRGB interpolation between neon pink and cyan goes through grey. HSV interpolation keeps a hue but its lightness is not perceptual, so the midpoint is too dark or too light. OKLab (Ottosson, 2020, [A perceptual color space for image processing](https://bottosson.github.io/posts/oklab/)) fixes the midpoint. OKLCH is that space in lightness, chroma, and hue, and it is in CSS Color Level 4 as `oklch()`. The demo converts through the published matrices and clamps chroma into gamut. Springs run on L, C, and hue separately, hue via sine and cosine.

Palette changes should feel like a dissolve over many seconds. A 12 second spring is the difference between a color scheme and a strobe.

## Models that run in the browser

| Piece | What it gives you | Size | Latency | License | Fit for Psy-CAD |
| --- | --- | --- | --- | --- | --- |
| Meyda 5.6.3 | RMS, loudness, centroid, flux, flatness, rolloff, MFCC, chroma, mel bands | 16 KB minified | Well under a frame | MIT | Good if you would rather not own the FFT code. The demo inlines the few features it needs instead. |
| essentia.js 0.1.3 | Most of Essentia via WASM, plus a TensorFlow.js model runner | WASM about 1.9 MB, glue about 2.4 MB in the UMD build; the paper cites about 2.5–3 MB for a full build | Features can be real time. Models cannot. | AGPL-3.0 | Do not link it into the visualizer. AGPL on a Pages site is a trap, and the features are already small enough to write. |
| MusiCNN embedding | Auto-tag embedding used under the mood heads | 3.1 MB, 787K parameters | Receptive field 3 s. Inference from a few hundred milliseconds to many seconds depending on the device (Correya et al., TISMIR) | Weights CC BY-NC-SA 4.0 | Too slow and too restricted. A 3 s patch can steer a palette, but not glow, and the non-commercial terms do not belong in the repo. |
| DEAM / emoMusic / MuSE heads | Valence and arousal, scale 1–9, on top of MusiCNN or VGGish | The head is small. The embedding is not. | Same 3 s patch | CC BY-NC-SA 4.0 | The reference research system. Not the runtime. |
| VGGish embedding | Same family, larger | 276 MB | Often fails on phones (the Essentia.js paper could not run it on iOS or some Android) | Same non-commercial terms | No. |
| TensorFlow.js | Runtime for those graphs | Hundreds of KB to a few MB | Extra startup | Apache-2.0 | Only worth it if a model is worth it. Here it is not. |
| ONNX Runtime Web | Same idea, different files | WASM backend often several MB, sometimes more with SIMD/JSEP | Model dependent | MIT | Same conclusion. |
| The demo's 8→4→2 net | Valence and arousal from the eight features above | Under 1 KB of weights | Under 0.1 ms | Original, in this repo | A teaching tool. It shows saturation (busy passages pin arousal instead of growing forever) and a joy floor. Do not ship it in place of the linear formula. The formula is easier to tune and just as honest. |

Meyda is described in Rawlinson, Segal, and Fiala, "Meyda: an audio feature extraction library for the Web Audio API" (Web Audio Conference 2015), and the feature list is at [meyda.js.org](https://meyda.js.org/audio-features.html). Essentia.js is Correya, Bogdanov, Joglar-Ongay, and Serra, "Audio and Music Analysis on the Web using Essentia.js" (Transactions of the ISMIR, [10.5334/tismir.111](https://transactions.ismir.net/articles/10.5334/tismir.111)). The model zoo, including the DEAM arousal/valence heads (`deam-msd-musicnn` and the emoMusic and MuSE variants), is at [essentia.upf.edu/models.html](https://essentia.upf.edu/models.html). Current model terms are [CC BY-NC-SA 4.0](https://essentia.upf.edu/licensing_information.html). The TISMIR paper described an earlier non-commercial grant (BY-NC-ND). Either document rules out vendoring the weights.

The demo's approach **g** runs the tiny network live. A button probes the Essentia WASM URL with a HEAD request and reports the status. It does not instantiate the library. That is deliberate.

Why the network is not "just as good as DEAM, smaller": the weights were set by hand from the Eerola grouping, then checked against two synthetic feature vectors (calm major versus busy minor). They were not trained on DEAM, emoMusic, or MuSE. On the bundled loop, linear valence falls from about 0.81 in the major section to about 0.46 in the minor section, while arousal stays near 0.5 because the tempo does not change. The network pushes arousal high in both sections (the onsets saturate the tanh) and still drops valence in the minor section. That difference is the point of having both modes. The linear one is the one to ship, because its numbers stay in a range where chroma and hue still have room to move.

## What the demo is comparing

The page is one slowly tumbling wireframe, a trace grid, and a slab, drawn twice. Both halves share one rotation (`0.18 rad/s`, plus a slow idle tilt). Audio never touches that angle. The left half is always raw bands. The right half is the selected approach.

The loop is original, generated in the page: 108 BPM, eight bars of A major, eight bars of A minor, tonic-heavy melody, a quiet cadence, a kick, and a short hat. No third-party recording. One click on **Play sample**. A file can be dropped anywhere. Microphone and `getDisplayMedia` tab audio are there; tab audio needs a Chromium browser and an explicit audio share, and it is not monitored back to the speakers (that would double it or howl). File and sample go through a light limiter after the analyser, so the limiter cannot hide dynamics from the features.

| Mode | What the right half does |
| --- | --- |
| a Raw bands | Fixed neon. Line opacity is unsmoothed band energy. This is the flicker. |
| b Envelopes | Same neon. Attack, release, and a percentile window. The glow breathes. |
| c Beat pulses | Same neon. A halo on rate-capped onsets. Radius is fixed. |
| d Centroid color | Hue follows brightness. Amber to ice. |
| e Key / chroma | Hue follows the circle of fifths. Minor cools it. |
| f Mood palette | Linear valence and arousal drift OKLCH over the spring. |
| g Mood network | The small net, then a joy floor (default 0.38) so the painted valence cannot collapse to black. The readout still shows the raw net. |

Knobs affect the right half only. Meters (bands, chroma, flux, circumplex, the numeric readout, swatches) are the shared analysis, so they keep moving when you change approaches. **Cycle** walks the approaches every few seconds.

Approach **b** plus the color sum in "What to ship" is the recommendation. Approach **a** is the control. Approach **g** is the answer to "could we run a mood model": yes, a tiny one, and no, not Essentia, not for this picture.

## Sources

- Bello, Daudet, Abdallah, Duxbury, Davies, Sandler. "A Tutorial on Onset Detection in Music Signals." IEEE TSAP, 2005.
- Böck, Widmer. "Maximum Filter Vibrato Suppression for Onset Detection." DAFx, 2013.
- Correya, Bogdanov, Joglar-Ongay, Serra. "Audio and Music Analysis on the Web using Essentia.js." TISMIR, 2021. https://transactions.ismir.net/articles/10.5334/tismir.111
- EBU Tech 3341 (loudness metering), Tech 3342 (loudness range).
- Eerola, Lartillot, Toiviainen. "Prediction of Multidimensional Emotional Ratings in Music from Audio Using Multivariate Regression Models." ISMIR, 2009. https://ismir2009.ismir.net/proceedings/PS4-8.pdf
- Ellis. "Beat Tracking by Dynamic Programming." JNMR, 2007.
- Essentia licensing and models. https://essentia.upf.edu/licensing_information.html https://essentia.upf.edu/models.html
- Fitzgerald. "Harmonic/Percussive Separation using Median Filtering." DAFx, 2010.
- Fujishima. "Realtime Chord Recognition of Musical Sound." ICMC, 1999.
- Geiss. MilkDrop preset authoring guide (`bass`, `mid`, `treb`, `bass_att`, `mid_att`, `treb_att`). https://geisswerks.com/milkdrop/milkdrop_preset_authoring.html
- Glasberg, Moore. ERB scale. Bark: Zwicker. Mel filterbanks: Slaney, HTK.
- Gómez. "Tonal Description of Music Audio Signals." PhD, UPF, 2006.
- Grey, Gordon. "Perceptual effects of spectral modifications on musical timbres." JASA, 1978.
- IEC 61672-1, A-weighting.
- ITU-R BS.1770-4 (K-weighting, LUFS). ITU-R BT.1702 (flash and pattern).
- Jehan. "Creating Music by Listening." PhD, MIT, 2005.
- Johnston. "Transform coding of audio signals using perceptual noise criteria." IEEE JSAC, 1988.
- Klapuri, Eronen, Astola. "Analysis of the Meter of Acoustic Musical Signals." IEEE TASLP, 2006.
- Krumhansl, Kessler. "Tracing the dynamic changes in perceived tonal organization." Psychological Review, 1982. Krumhansl, *Cognitive Foundations of Musical Pitch*, Oxford, 1990.
- Meyda. https://meyda.js.org/audio-features.html MIT. Rawlinson, Segal, Fiala, WAC 2015.
- MPEG-7 AudioSpectrumFlatness, AudioSpectrumCentroid.
- Ono, Miyamoto, Le Roux, Kameoka, Sagayama. "Separation of a monaural audio signal into harmonic/percussive components." EUSIPCO, 2008.
- Ottosson. "A perceptual color space for image processing." 2020. https://bottosson.github.io/posts/oklab/
- Peeters. "A large set of audio features for sound description (CUIDADO)." IRCAM, 2004.
- projectM. Open-source MilkDrop reimplementation. https://github.com/projectM-visualizer/projectm
- Resolume manual, Audio Analysis / FFT, Gain and Fall. https://resolume.com/support/en/parameter-animation Resolume 7.29 release notes (Lin/Log/Mel, spectral flux, centroid, flatness).
- Russell. "A circumplex model of affect." Journal of Personality and Social Psychology, 1980.
- Scheirer. "Tempo and Beat Analysis of Acoustic Musical Signals." JASA, 1998.
- Spotify Web API, Get Track's Audio Features (deprecated for new apps, 27 Nov 2024). https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api
- Synesthesia 1.19 changelog (OSC output of audio uniforms such as `syn_BassLevel`). https://www.synesthesia.live/public-release/changelog/1.19.0.52.html
- TouchDesigner Lag CHOP. https://docs.derivative.ca/Lag_CHOP Audio Band EQ CHOP. https://docs.derivative.ca/Audio_Band_EQ_CHOP
- W3C. WCAG 2.2, Understanding 2.3.1 Three Flashes or Below Threshold. https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html
- Winamp AVS. `getspec` / `getosc` superscopes. Nullsoft.
- Yang, Chen. "Machine Recognition of Music Emotion: A Review." ACM TIST, 2012.
