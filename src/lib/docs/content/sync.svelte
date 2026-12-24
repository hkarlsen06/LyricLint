<script lang="ts">
	import { resolve } from '$app/paths';
	import DocsFigure from '#lib/ui/docs/DocsFigure.svelte';
	import Keys from '#lib/ui/docs/Keys.svelte';
</script>

<h2 id="sync-mode">Sync the lyrics</h2>
<p>
	Syncing times every line in one pass: the song plays, and you tap as each line begins. First <a
		href={resolve('docs/audio/')}>attach the song</a
	>.
</p>
<ol>
	<li>
		Press <strong>Sync lyrics</strong> in the player, or <Keys combo="Ctrl-Alt-s" /> from anywhere.
		The song plays from the start, and the caret waits on the first lyric line.
	</li>
	<li>
		A small arrow points at the line the run starts on. Press <Keys combo="Space" /> when you hear
		that line start, or press <strong>Tap</strong>. The line lights up. Read along it, and tap again
		when you hear the next line start. Section headers and blank lines are skipped.
	</li>
	<li>
		Tapped too early or too late? <Keys combo="Backspace" /> takes the last tap back and backs the song
		up to the line before, so you can tap it again.
	</li>
	<li>
		The run ends after the last line. <strong>Stop syncing</strong>, or
		<Keys combo="Ctrl-Alt-s" />, ends it sooner. <Keys combo="Escape" /> pauses and resumes without
		leaving the run, as it does everywhere else.
	</li>
</ol>
<DocsFigure
	name="workbench-player"
	alt="An example track is synced to every lyric line with Space in an accelerated demonstration. Dragging the player's scrubber moves the yellow highlight through the lyrics. Clicking a line number jumps to that line and plays it. On-screen keypresses show Escape pausing and resuming two seconds earlier, then Shift+Escape and Option+Escape stepping between synced lines."
/>
<p>
	While a run is on, the player lists its keys: Space to tap, Backspace to take a tap back, Escape to
	pause or play, and <Keys combo="Ctrl-Alt-s" /> to stop. <Keys combo="Space" /> taps from anywhere
	except a text field, a button, or a link. The
	lyrics do not take typing during a run: a letter, a paste or a delete does nothing, and a message says
	to stop syncing first. Press <strong>Stop syncing</strong>, fix the word, then press
	<strong>Sync lyrics</strong> to pick up at the last timed line. Pausing holds the run: press play to
	keep tapping. Detaching the audio ends the run and keeps the times you tapped.
</p>
<p>
	Fast lines are easier at a slower speed. Pick 0.75× or 0.5× before you start. The times still
	match the song at full speed.
</p>
<ul>
	<li>
		<strong>A half-timed song</strong> picks up at the last timed line, so you hear a line of run-up
		before the first untimed one. <strong>Skip timed lines</strong> jumps ahead to the next gap during
		a run.
	</li>
	<li>
		<strong>A fully timed song</strong> shows <strong>Retime lyrics</strong>, which starts a fresh pass
		from the top. Each tap replaces that line's time. A pass that reaches the last line keeps the new
		times. Stop earlier and the player asks which to keep: <strong>Keep new timing</strong> leaves the
		lines as you just tapped them, and <strong>Restore previous</strong> puts back the times they had
		before the pass. The question stays until you answer it.
	</li>
	<li>
		<strong>Selected lines</strong> change the button to <strong>Sync selection</strong>. The run
		times only those lines and stops after the last one.
	</li>
</ul>
<p>
	Repeated sections you have <a href={resolve('docs/section-links/')}>linked</a> time themselves. When
	the run reaches a linked copy whose earlier copy you already tapped, one tap on its first line times
	the rest of the copy from the earlier one's rhythm, as far as the two copies line up, and the song
	jumps ahead to match.
</p>
<p>
	The player says what was timed, for example <em>Chorus 2: 3 lines timed from Chorus 1</em>, and
	keeps saying it until you tap into the next section. Press <strong>Time by hand</strong> beside it to
	go back to the first line of that section and tap the rest yourself. If the copy was the last
	section of the song, the run has already finished: the message stays, and
	<strong>Time by hand</strong> starts a run over that section alone.
</p>
<p>
	Each copied time has a <strong>~</strong> in front of it in the column of times until you play
	that line, or set its time yourself. A time without the mark is one you tapped or have heard.
</p>

<h2 id="anchors">Line times</h2>
<p>
	With audio attached, a column of times runs down the right side of the lyrics. A timed line shows
	its time. Beside an untimed line, press <strong>Anchor this line</strong> to time it at the current
	point in the song, or press <Keys combo="Ctrl-Alt-m" /> with the caret on the line.
</p>
<p>
	To correct a time, press <strong>Adjust this line's time</strong> beside it. The time shows to
	the hundredth of a second, with buttons that move it 0.25 seconds earlier or later.
	<strong>Delete this line's timing</strong> clears it.
</p>
<p>
	The <strong>Song</strong> tab offers the same for the caret's line under
	<strong>Timing</strong>. Open <strong>Time one line by hand</strong>, type an exact <strong>Time in seconds</strong> and press
	<strong>Set time</strong>, or use <strong>Earlier 0.25s</strong>, <strong>Later 0.25s</strong>,
	<strong>Use playback time</strong>, and <strong>Clear line time</strong>. This is the way to time
	lines with a screen reader, which the time column does not reach.
</p>
<p>
	Times stay with their lines as you edit. Changing a line's words keeps its time, deleting the line
	deletes it, and joining two lines keeps the earlier time. Typing never writes a time on its own.
</p>
<p>
	Every timing change is an undo step. <Keys combo="Mod-z" /> takes back the last tap, the last correction,
	or the last deleted time, and leaves your lyrics as they are. Redo brings it back.
</p>
<p>
	As the song plays, the line being sung is highlighted. Once two or more lines are timed, <strong
		>Follow the playing line</strong
	> in the player scrolls the lyrics along with the song.
</p>

<h2 id="jump">Jump to a line</h2>
<p>
	Press a timed line's number, or its time, to play from that line. The caret stays where it is, so
	you can listen to one part while typing in another.
</p>
<p>
	<Keys combo="Ctrl-Alt-Enter" /> plays from the caret's line, or from the nearest timed line above it.
	On an untimed line with a <code>[?]</code>, it plays from
	<a href="{resolve('docs/audio/')}#unclear">where you wrote the mark</a>.
</p>
<p>
	Back and forward in the player step between timed lines that are within 10 seconds, and move 2
	seconds otherwise.
</p>

<h2 id="import">Open synced lyrics</h2>
<p>
	If you already have the song as an <code>.lrc</code> file, LyricLint keeps its line times. There are
	three ways to bring it in.
</p>
<ul>
	<li>
		Press <strong>Open</strong>, then <strong>Import…</strong>, and choose the file. It opens as a new
		'scribe.
	</li>
	<li>
		Drop the file on the lyrics. An empty 'scribe takes it, and keeps the song you attached. If there
		are lyrics already, the file opens as a new 'scribe. You can drop the song with it.
	</li>
	<li>
		Paste the file's text. The times move from the text to the lines, and one undo brings back the text
		as you pasted it.
	</li>
</ul>
<p>
	LyricLint says how many lines have a time and what it left out. A 'scribe has one time per line, so
	word-by-word times go, and a line the file lists once with several times is written out at each of
	them. The song's title names the 'scribe. The artist and the other details in the file are left out.
</p>
<p>
	Line times show beside the lyrics once you <a href={resolve('docs/audio/')}>add the song</a>.
</p>

<h2 id="export">Export the timings</h2>
<p>
	Once lines are timed, the <strong>Song</strong> tab lists <strong>Timed lyrics</strong> under
	<strong>Export</strong>. Choose LRC, SRT, or VTT and press <strong>Export</strong> beside it. The file lists the timed lines in
	time order, without markup a music player cannot read.
</p>
<p>
	<strong>Delete line timings…</strong>, under <strong>Timing</strong>, clears every time in the 'scribe after you confirm. The lyrics
	are untouched, and one undo brings every time back.
</p>
