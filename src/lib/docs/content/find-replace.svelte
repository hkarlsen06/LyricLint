<script lang="ts">
	import { resolve } from '$app/paths';
	import Keys from '#lib/ui/docs/Keys.svelte';
</script>

<h2 id="find">Find a word or phrase</h2>
<ol>
	<li>
		Press <Keys combo="Mod-f" /> anywhere in the workbench, or the magnifier above the lyrics (<strong
			>Find and replace</strong
		>). Text you have selected becomes the search.
	</li>
	<li>
		Type in <strong>Find</strong>. Every match is highlighted in the lyrics and the bar counts them,
		such as <code>2 of 7</code>. The match you are on is underlined.
	</li>
	<li>
		<Keys combo="Enter" /> goes to the next match and <Keys combo="Shift-Enter" /> to the previous one.
		The arrows beside the count do the same.
	</li>
</ol>
<p>
	A search typed in lower case finds either case. A capital anywhere in the search makes it exact:
	<code>Hold</code> finds <code>Hold</code> and nothing else.
</p>
<p>
	<Keys combo="Escape" /> closes the bar and leaves the match selected in the lyrics. The magnifier closes
	it too.
</p>

<h2 id="words">Whole words</h2>
<p>
	A search that starts or ends with a letter or a digit looks for whole words. <code>me</code> does
	not find the letters in <code>home</code> or <code>something</code>.
</p>
<p>
	When the same letters also sit inside other words, a button after the count says how many, such as
	<strong>Include 3 inside other words</strong>. Press it to count them in: the highlight, the count,
	and both replace buttons then cover them too. <strong>Leave out 3 inside other words</strong> goes
	back. A new search starts with whole words again.
</p>
<ul>
	<li>
		A word joined by an apostrophe is one word, so <code>don</code> is not found in
		<code>don't</code>.
	</li>
	<li>
		A word beside a short ending or an elision is still found on its own: <code>girl</code> in
		<code>girl's</code>, <code>amour</code> in <code>l'amour</code>.
	</li>
	<li>Accented and non-Latin letters count as letters, so <code>caf</code> is not found in café.</li>
	<li>
		In scripts written without spaces, such as Japanese, Chinese, and Thai, a search finds its text
		wherever it is written.
	</li>
</ul>

<h2 id="replace">Replace</h2>
<ol>
	<li>
		Type the new text in <strong>Replace with</strong>. The match you are on shows the change as a
		preview: the old text struck out and the new text beside it.
	</li>
	<li>
		Press <strong>Replace</strong>, or <Keys combo="Enter" /> in the field, to change that match and move
		to the next. When the match is off screen, the first press brings it into view and the next press
		replaces it.
	</li>
	<li>
		Press <strong>Replace all</strong> to change every counted match at once. The button carries the
		count, such as <strong>Replace all 7</strong>, and <Keys combo="Mod-z" /> takes the whole batch back.
	</li>
</ol>
<p>
	With a search typed in lower case, each replacement takes the capitals of the match it replaces.
	Replacing <code>hold</code> with <code>wait</code> turns <code>Hold</code> into <code>Wait</code>
	and <code>HOLD</code> into <code>WAIT</code>. Capitals you type in the replacement are kept. When
	the search has a capital, the replacement is written exactly as typed.
</p>
<p>
	A replacement inside a <a href={resolve('docs/section-links/')}>linked section</a> reaches every copy
	of it.
</p>
