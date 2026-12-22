// Blog post, scheduled 2026-12-04 10:00 (Asia/Dhaka): "How to Remove Background Noise from Audio". Image: /assets/blog/noise.webp (in D1)
// (scenes-blog.js "noise"). Features: Clean Up Audio (Noise Reduction effect, added 2026-12-05; AI methods 2026-12-21), Effects ▸ Audio
// Effects (High-Pass, DeHum, Noise Gate, Parametric EQ, Compressor), File ▸ Export Audio — docs audio-effects.
// Updated 2026-12-05 for Noise Reduction; 2026-12-21 for Clean Up Audio (AI Standard / High quality); 2026-12-22 for Remove whine.
import { savePostScript, fig, tip } from './save.mjs';

const IMG = '/assets/blog/noise.webp';
const html = `<p>Traffic rumble, a humming fridge, wind, the hiss between words — background noise makes even a great interview hard to listen to. This guide shows how to remove background noise from audio in a video: one click with Noise Reduction, then a few effects for rumble, hum and clarity — and how to save the cleaned audio on its own. You'll use Reelsmith, a free editor that runs in your browser, so your recordings are never uploaded.</p>
${fig(IMG, 'Remove background noise from audio: Parametric EQ, High-Pass, DeHum and Noise Gate on an outdoor interview clip', 'An outdoor interview with High-Pass (100 Hz), DeHum, Noise Gate and a gentle EQ on its audio — all in Effect Controls ▸ Audio.')}
<h2>First, find out what kind of noise it is</h2>
<p>Play the clip with headphones and listen to a pause between sentences. Different noises need different tools:</p>
<ul><li><strong>Noise under the voice</strong> — a fan, air-conditioning, traffic, room noise, hiss, keyboard clicks → <strong>Clean Up Audio</strong> (Noise Reduction).</li><li><strong>Low rumble</strong> — traffic, wind, footsteps, air-conditioning, bumps on the desk → <strong>High-Pass</strong>.</li><li><strong>A thin whine you hear only while someone talks</strong> — the laptop's electronics or fan picked up by its built-in mic → <strong>Remove whine</strong> (part of Clean Up Audio).</li><li><strong>A deep steady hum</strong> — electrical hum from lights, cables or a cheap power adapter → <strong>DeHum</strong>.</li><li><strong>Hiss or room noise between words</strong> → <strong>Noise Gate</strong>.</li><li><strong>A dull or boomy voice</strong> → <strong>Parametric EQ</strong>.</li></ul>
<h2>Step 1: Select the audio clip</h2>
<p>Open <a href="/">the editor</a>, import your video and drag it onto the timeline. The sound lands on <strong>A1</strong>. Click that audio clip. You add the effects below by dragging them from <strong>Effects ▸ Audio Effects</strong> onto the clip; their controls appear in <strong>Effect Controls ▸ Audio</strong>.</p>
<h2>Step 2: Remove background noise with Clean Up Audio</h2>
<p>Right-click the clip and choose <strong>Clean Up Audio</strong> (it works on the video clip too — it cleans its audio). A small AI voice model, trained on thousands of voices and noises, keeps the voice and removes the rest — also <em>while</em> someone is speaking, and also noise that changes, like traffic or keyboard clicks. It is downloaded once and runs on your own device; your audio is never uploaded. This is called <a href="https://en.wikipedia.org/wiki/Noise_reduction" target="_blank" rel="noopener">noise reduction</a>.</p>
<ul><li><strong>Reduction</strong> sets how far the noise goes down. 30 dB is the default; 40 dB removes as much as the model can.</li><li>If the voice starts to sound robotic, lower Reduction.</li><li>Under <strong>Method</strong>, choose <strong>AI voice cleanup — High quality</strong> for the cleanest, most natural voice, especially with hiss, loud noise or room echo. It uses DeepFilterNet 3, needs a one-time download of about 10 MB and a bit more computer power, and makes the voice mono.</li></ul>
${tip('The AI is made for voice: it treats music as noise. Use it on the voice clip, not on your music track.')}
<h3>A thin whine while someone talks? Remove whine</h3>
<p>Classes, meetings and screen recordings made on a laptop often have a thin, high "nnnn" under the voice that stops in the pauses. It comes from the laptop's own electronics or fan, heard by its built-in microphone; the recording app mutes the pauses, so you only hear it while someone speaks. The AI can't tell it apart from the voice, so it stays — and the voice around it can start to sound watery.</p>
<ul><li>Clean Up Audio listens for a whine and turns on <strong>Remove whine</strong> by itself when it hears one. You'll find the checkbox in Effect Controls ▸ Audio ▸ Noise Reduction.</li><li>If the AI makes the voice sound worse, set <strong>Method</strong> to <strong>Whine remover only</strong>. It removes just the thin tones and leaves the rest of the voice exactly as it was.</li><li>It follows the whine when its pitch changes during a long recording, so one setting works for a whole lecture.</li></ul>
<h2>Step 3: Cut the rumble with High-Pass</h2>
<p>Drag <strong>High-Pass (remove rumble)</strong> onto the clip. It removes everything below the <strong>Cut-off</strong>. Start at 80 Hz for a voice and try up to 120 Hz for wind or traffic. A voice has little below that, so it stays natural while the rumble disappears. If the voice starts to sound thin, lower the cut-off again.</p>
<h2>Step 4: Remove electrical hum with DeHum</h2>
<p>Drag <strong>DeHum (50/60 Hz)</strong> onto the clip. Choose <strong>50 Hz</strong> if the recording was made in Europe, Asia, Africa or Australia, and <strong>60 Hz</strong> in North America and parts of South America — it matches the mains electricity. DeHum removes the tone and its harmonics.</p>
<h2>Step 5: Silence any hiss left in the gaps with Noise Gate</h2>
<p>After Clean Up Audio you usually won't need this. If some hiss is still audible in the pauses, drag <strong>Noise Gate</strong> onto the clip. It silences the audio while it is quieter than the <strong>Threshold</strong>, so hiss between words vanishes while speech passes through (<a href="https://en.wikipedia.org/wiki/Noise_gate" target="_blank" rel="noopener">how a noise gate works</a>).</p>
<ol><li>Play a part with pauses.</li><li>Raise the threshold slowly until the hiss in the pauses disappears.</li><li>If the beginnings or ends of words get cut off, lower it a little.</li></ol>
${tip('A gate works best after the noise, rumble and hum are gone, because they keep the level above the threshold. That is why the order matters: Clean Up Audio, High-Pass, DeHum, then Noise Gate.')}
<h2>Step 6: Make the voice clearer with EQ</h2>
<p>Drag <strong>Parametric EQ (3-band)</strong> onto the clip:</p>
<ul><li><strong>Low (200 Hz)</strong> down 2–4 dB if the voice sounds boomy or muddy.</li><li><strong>Mid</strong> up 1–3 dB around 2,000–3,000 Hz for presence.</li><li><strong>High (4 kHz)</strong> up a little for clarity — but not too much, or hiss comes back.</li></ul>
<p>Finally, add the <strong>Compressor</strong> to even out loud and quiet words, and use <strong>Normalize Loudness…</strong> (right-click the clip) to set the final level. All these effects are explained in <a href="/docs/audio-effects/">Audio effects: EQ, compressor, noise removal</a>.</p>
<h2>Step 7: Export the clean video — or only the audio</h2>
<p>Click <strong>Export</strong> to save the video with the cleaned sound. Need the audio separately — for a podcast, a voiceover or another editor? Choose <strong>File ▸ Export Audio…</strong> and save it as <strong>M4A</strong> (small) or <strong>WAV</strong> (lossless). Every effect is included in both.</p>
<h2>When noise can't be removed</h2>
<p>These tools remove most noise, but they can't take music or other people talking out from under a voice, and a very loud noise right over a word (a siren, a car horn) always leaves a trace. In that case:</p>
<ul><li>Cut the noisiest moment, or cover it with B-roll and music.</li><li>Re-record the line as a voiceover — see <a href="/blog/how-to-record-a-voiceover/">how to record a voiceover</a>.</li><li>Add captions so every word is still understood.</li></ul>
<h2>Prevent noise next time</h2>
<ul><li>Get the microphone close to the mouth — a clip-on mic beats the camera's built-in one.</li><li>Use a foam or fur windscreen outdoors.</li><li>Turn off fans, fridges and air-conditioning while recording.</li><li>Record 10 seconds of silence first, so you can hear what noise is in the room.</li></ul>
<h2>Frequently asked questions</h2>
<h3>Do the effects change my original file?</h3>
<p>No. They are applied during playback and export; the file on your computer stays as it is. Remove an effect with its chip in Effect Controls.</p>
<h3>Why do I hear a whine only when the person talks?</h3>
<p>The whine is always there in the recording — usually from the laptop's electronics or fan — but the recording app silences the pauses, so it only comes through with the voice. Turn on Remove whine in Noise Reduction (Clean Up Audio usually does it for you), or choose Method ▸ Whine remover only.</p>
<h3>Can I save only the cleaned audio?</h3>
<p>Yes. After removing the noise, choose File ▸ Export Audio… and pick M4A or WAV. It saves the sound of the sequence without the picture.</p>
<h3>Can I use the same settings on other clips?</h3>
<p>Yes. Apply the same effects to the other clips from that recording; the settings that worked for one usually work for all.</p>
<h3>Is my audio uploaded?</h3>
<p>No. All processing happens in your browser, on your device.</p>
<p>Ready? <a href="/">Open the editor</a>, or make a quiet recording louder with <a href="/tutorials/make-quiet-audio-louder/">this tutorial</a>.</p>`;

await savePostScript({
  title: 'How to Remove Background Noise from Audio in a Video (Free)',
  slug: 'remove-background-noise-from-audio',
  section: 'blog', status: 'published', publishAt: new Date('2026-12-04T10:00:00+06:00'),
  excerpt: 'Remove background noise from audio in a video: one-click AI Clean Up Audio for fan, traffic and room noise, High-Pass for rumble, DeHum for hum and EQ for clarity — then export the clean audio. Free in your browser.',
  metaTitle: 'Remove Background Noise from Audio (Free)',
  metaDescription: 'Remove background noise from audio with one-click AI Clean Up Audio, cut rumble and hum, and export clean audio — free in your browser, no upload.',
  focusKeyword: 'remove background noise from audio', synonyms: 'remove background noise, noise reduction, remove hum, remove hiss, clean up audio',
  keywords: 'remove background noise, noise reduction, noise gate, high pass filter, remove hum, clean audio, free video editor',
  category: 'tutorials',
  featuredImage: { src: IMG, alt: 'Remove background noise from audio: High-Pass, EQ and Noise Gate settings on an interview clip' },
  contentHtml: html, order: 99,
});
process.exit(0);
