<script lang="ts">
	import { resolve } from '$app/paths';
	import DocsFigure from '#lib/ui/docs/DocsFigure.svelte';
	import Keys from '#lib/ui/docs/Keys.svelte';
	import * as Alert from '#lib/ui/primitives/alert/index.js';
</script>

<h2 id="attach">Attach audio</h2>
<p>
	Press the music note at the top right of the editor. Its tooltip reads <strong
		>Add audio source</strong
	>, and it opens a dialog with every source this copy of LyricLint offers:
</p>
<ul>
	<li><strong>Choose a file…</strong> plays an audio file from your computer.</li>
	<li>
		The YouTube field takes a video link, or a search where the field says so. Apple Music and
		Spotify have their own search fields when they are available. See <a
			href={resolve('docs/audio-sources/')}>YouTube, Apple Music, and Spotify</a
		>.
	</li>
</ul>
<p>You can also drop an audio file straight onto the lyrics.</p>
<DocsFigure
	name="docs-audio"
	alt="The Add audio source dialog open over the workbench, with a field for each streaming source and a Choose a file button at the foot."
/>
<p>
	The song belongs to the 'scribe. Each 'scribe remembers its own audio and the point where you
	stopped, and switching 'scribes switches the song. If the 'scribe still has its default name, the
	song's title becomes its name.
</p>
<p>
	To change or remove the song, press the note again (now <strong>Change audio source</strong>). The
	dialog shows the current song first, with a minus button that detaches it.
</p>

<h2 id="transport">Pause, replay, and step</h2>
<p>
	The player sits under the editor: back, play, forward, the elapsed time, and a seek bar. Your
	hands can stay on the keyboard, because the Escape key drives it:
</p>
<ul>
	<li><Keys combo="Escape" /> plays and pauses.</li>
	<li><Keys combo="Shift-Escape" /> goes back.</li>
	<li><Keys combo="Alt-Escape" /> goes forward.</li>
</ul>
<p>
	These work while you type in the lyrics and during a sync run, and a fumbled press never types a
	character. When something else is open, such as a finding's popover or the find bar, the first
	Escape closes that instead.
</p>
<p>
	Back and forward jump to the previous or next timed line when one is within 10 seconds, and move 2
	seconds otherwise. Hover either button to see which it will do. Once lines are timed, see <a
		href={resolve('docs/sync/')}>Synced lyrics</a
	>.
</p>
<p>
	Resuming after a pause backs up 2 seconds, so you hear the words again before the gap you were
	typing into. After you drag the seek bar, playback starts exactly where you put it.
</p>
<p>
	The speed menu beside the seek bar slows the song to 0.75× or 0.5×, or speeds it up to 1.5×. It
	lists only the speeds the current source can play. A local file keeps its pitch when slowed.
</p>
<p>
	Function keys, the <kbd>J</kbd> <kbd>K</kbd> <kbd>L</kbd> keys, and your keyboard's media keys
	work too. They are all on <a href={resolve('docs/shortcuts/')}>Keyboard shortcuts</a>.
</p>

<h2 id="loop">Repeat a passage</h2>
<ol>
	<li>Play or seek to where the passage starts, and press <strong>Loop</strong>.</li>
	<li>Play or seek past where it ends, and press <strong>End here</strong>.</li>
	<li>
		The button now shows the passage's start and end times, and playback repeats it. Press the button
		again to stop repeating.
	</li>
</ol>
<p>
	Before you press <strong>End here</strong>, the <strong>Cancel loop</strong> button next to it drops
	the start. Pausing keeps the loop. Seeking outside the passage, changing the audio, or starting to
	sync the lyrics clears it.
</p>

<h2 id="sides">Hear the backing vocals</h2>
<p>
	Press <strong>Sides only</strong> while the song plays to take out whatever is in the middle of the
	stereo mix. That is usually the lead vocal, the bass, and the kick drum, so wide backing vocals and
	ad-libs stand out. The first press for a song takes a moment while your browser prepares them. Press
	it again to hear the whole mix. The song keeps its place.
</p>
<p>
	The button shows for local stereo files of up to 10 minutes. On a phone or tablet, which have less
	memory, the limit is 7 minutes and 30 MB. A mono file has no sides, a few files do not say exactly
	how long they are, which the sides need, and browsers do not let LyricLint change
	the sound of YouTube, Apple Music, or Spotify. Backing vocals mixed in the middle go out with the
	lead, and the lead's echo often stays.
</p>

<h2 id="unclear">Go back to unclear lyrics</h2>
<ol>
	<li>
		When you cannot make out a word, press <Keys combo="Ctrl-Alt-u" />, or the
		<strong>[?]</strong> button above the lyrics. LyricLint writes <code>[?]</code> and remembers where
		the song was.
	</li>
	<li>
		Later, press <Keys combo="Ctrl-Alt-b" /> to select the next <code>[?]</code>. Add
		<Keys combo="Shift" /> to go to the previous one.
	</li>
	<li>
		Press <Keys combo="Ctrl-Alt-Enter" /> to hear it again. Playback starts 6 seconds before the place
		it remembers, or at the start of the line if the line is <a href={resolve('docs/sync/')}>timed</a
		>.
	</li>
	<li>Type the words. They replace the <code>[?]</code>.</li>
</ol>
<p>
	The <strong>Song</strong> tab lists every <code>[?]</code> left under
	<strong>Unclear lyrics</strong>. Press a line to select its <code>[?]</code>, or the time beside it
	to play from there. <strong>Copy list</strong> copies the lines and their times, so you can ask somebody
	else to listen.
</p>
<p>
	A <code>[?]</code> has no time if you typed or pasted it, or wrote it before you had played the
	song. To give it one, select it while you listen and press <Keys combo="Ctrl-Alt-u" /> again. These
	times stay out of the lyrics and out of the timed files you export.
</p>

<h2 id="clues">Get clues for a missing word</h2>
<p>
	When you have listened enough and still cannot tell, the rest of the song often narrows it down.
	Put the caret on the line and press <strong>Clues</strong> at its end, or
	<Keys combo="Ctrl-Alt-w" />. On a phone or tablet, press <strong>Clues</strong> beside the line under
	<strong>Unclear lyrics</strong> in the <strong>Song</strong> tab. The card shows common words that
	fit three things:
</p>
<ul>
	<li>
		<strong>Rhymes with</strong>: the line this one probably rhymes with, going by how the song's other
		lines rhyme.
	</li>
	<li><strong>Syllables</strong>: how many are missing for the two lines to be as long.</li>
	<li>
		<strong>You heard</strong>: any sound you caught, in the order you heard it. <code>f</code> or
		<code>str</code> is enough.
	</li>
</ul>
<p>
	Change any of them, or press <strong>Any</strong> to leave it out. <code>~</code> marks a near
	rhyme. If another line is the same around the gap, the card offers that line's words too.
</p>
<p>
	Press a word, or use the up and down arrow keys, to see it in the lyrics. Nothing is written until
	you press <strong>Use word</strong> or <kbd>Enter</kbd>. LyricLint has not heard the song, so these
	are words that fit, not what is sung. Listen again before you choose.
</p>
<p>
	Clues work in English lyrics only, because the word list is English. Swear words come up only when
	you type a sound from them, and slurs never do. The list downloads the first time you open Clues,
	then works offline, and no lyrics leave your device. Pronunciations come from the CMU Pronouncing
	Dictionary and the choice of words from SCOWL.
</p>

<h2 id="local-files">Local files</h2>
<Alert.Root>
	<Alert.Title>Local audio never leaves your device</Alert.Title>
	<Alert.Description>
		LyricLint plays the file from your disk. It does not upload it or copy it into the browser: the
		'scribe keeps only the file's name, a handle to it, and your place in it.
	</Alert.Description>
</Alert.Root>
<p>
	LyricLint accepts any audio file your browser can play, such as MP3, M4A, AAC, WAV, FLAC, Ogg, and
	Opus. A local file plays offline.
</p>
<p>When you come back to a 'scribe, its file returns at the point where you stopped:</p>
<ul>
	<li>
		In Chrome and Edge, the 'scribe keeps a handle to the file. While the browser still allows
		access, the song comes back on its own. Otherwise the player shows <strong
			>Reconnect audio</strong
		>: press it and allow access. The browser only asks after a press on the button itself, so
		Escape does not reconnect a file.
	</li>
	<li>
		Firefox and Safari cannot keep that handle. Press <strong>Reconnect audio</strong> and choose the
		file again.
	</li>
</ul>
<p>
	If you moved, renamed, or deleted the file since, LyricLint says it could not be reopened. Attach
	it again from the audio dialog. A <a href="{resolve('docs/scribes/')}#backup">workspace backup</a> brings
	back your 'scribes but not their audio files, so reconnect those after importing one.
</p>
