<script lang="ts">
	import { resolve } from '$app/paths';
	import DocsFigure from '#lib/ui/docs/DocsFigure.svelte';
	import Keys from '#lib/ui/docs/Keys.svelte';
	import * as Table from '#lib/ui/primitives/table/index.js';
</script>

<h2 id="read">Read a finding</h2>

<p>
	LyricLint checks the lyrics as you type and lists what it finds in the <strong>Review</strong> tab
	of the right panel. The same findings are underlined in the lyrics.
</p>

<DocsFigure
	name="docs-findings"
	alt="The Review tab with one finding expanded. It shows the message, the line number and cited source, an explanation, and a fix button, while the lyrics show the fix as a preview."
/>

<p>
	When several findings ask the same question, such as ten lines that end in a comma, the list shows
	them as one decision with ten places, and you work through its places.
</p>

<p>Each decision in the list starts with one line of facts:</p>

<ul>
	<li>A mark for how serious it is (see the table below).</li>
	<li>
		The line it is on. A decision with several places says how many instead, such as <strong
			>10 places</strong
		>, and the place you have open names its line, such as <strong>Place 2 of 10, line 9</strong>.
	</li>
	<li>
		The source it relies on, as a link. Point at the link or focus it to see which part of the page
		is cited and when LyricLint last checked it. When a finding cites several sources, they fold
		behind <strong>Sources</strong>.
	</li>
</ul>

<p>
	Some findings also say <strong>LyricLint reading</strong>. That marks a check that is LyricLint's
	own interpretation of the sources cited after it, rather than something a source states outright.
</p>

<Table.Root>
	<Table.Header>
		<Table.Row>
			<Table.Head>Severity</Table.Head>
			<Table.Head>Mark</Table.Head>
			<Table.Head>What it means</Table.Head>
		</Table.Row>
	</Table.Header>
	<Table.Body>
		<Table.Row>
			<Table.Cell>Error</Table.Cell>
			<Table.Cell>Cross in a circle</Table.Cell>
			<Table.Cell>
				The markup is broken, such as an unclosed bracket or a performer tag Genius does not support.
			</Table.Cell>
		</Table.Row>
		<Table.Row>
			<Table.Cell>Warning</Table.Cell>
			<Table.Cell>Exclamation mark in a triangle</Table.Cell>
			<Table.Cell>The lyrics depart from a reviewed Genius convention.</Table.Cell>
		</Table.Row>
		<Table.Row>
			<Table.Cell>Suggestion</Table.Cell>
			<Table.Cell><i>i</i> in a circle</Table.Cell>
			<Table.Cell>
				A judgment call or readability preference. Worth a look, and often fine to leave.
			</Table.Cell>
		</Table.Row>
		<Table.Row>
			<Table.Cell>Manual review</Table.Cell>
			<Table.Cell>Check mark in a circle</Table.Cell>
			<Table.Cell>
				LyricLint cannot tell whether this is right, such as a custom section header. Check it
				yourself.
			</Table.Cell>
		</Table.Row>
	</Table.Body>
</Table.Root>

<p>
	The chips above the list (<strong>Errors</strong>, <strong>Warnings</strong>, <strong
		>Suggestions</strong
	>, <strong>Manual review</strong>) show how many decisions of each kind there are in the list,
	counting a decision with several places once. Press a chip to hide or show that kind. The list
	keeps its order while you work through it, and sorts itself again when you press a chip or come
	back to the <strong>Review</strong> tab.
</p>

<p>
	Press a decision in the list to open it and read the explanation. The open decision shows the
	lyric line it is about, with the flagged words marked. A decision with several places lists every
	one of its lines, opens on the first, and <strong>Place 1 of 10, line 8</strong> under its line of
	facts steps to the others with <strong>Previous place</strong> and <strong>Next place</strong>. In
	the lyrics, point at an underline to see the same finding in a popover. When a line has several findings, a count at the
	end of the line lists them.
</p>

<p>To move between findings from the keyboard:</p>

<ul>
	<li>
		In the lyrics, <Keys combo="F2" /> goes to the next place with a finding and <Keys
			combo="Shift-F2"
		/> to the previous one.
	</li>
	<li>
		In the <strong>Review</strong> tab, use <strong>Previous</strong> and <strong>Next</strong>, or
		<Keys combo="Alt-Shift-ArrowUp" /> and <Keys combo="Alt-Shift-ArrowDown" />, to move from one
		decision in the list to the next. Each opens on its first place; <strong>Previous place</strong>
		and <strong>Next place</strong> reach the rest.
	</li>
</ul>

<p>
	Each of LyricLint's own checks has a page in the <a href={resolve('guidelines/')}
		>transcription guide</a
	> with examples and the reasoning behind it.
</p>

<h2 id="apply">Apply a fix</h2>

<p>
	When you open a finding that has a fix, the lyrics show the fix as a preview: struck-out text for
	what goes, and new text for what arrives. The open decision in the <strong>Review</strong> tab
	shows the same line with the same marks, so you can read the change without finding it in the
	lyrics. Nothing changes until you choose.
</p>

<ol>
	<li>Open the finding in the <strong>Review</strong> tab, or point at its underline.</li>
	<li>
		Read the preview. The fix button is labelled with the change itself, such as <strong
			>Replace with I'ma</strong
		>.
	</li>
	<li>Press the button.</li>
</ol>

<p>
	The fix is one step you can undo, and the next finding opens so you can keep going. In a decision
	with several places, its next place opens in the same spot. When a finding
	offers more than one fix, the first is the recommended one. Point at or focus any of them to
	preview it.
</p>

<p>
	If the line a fix would change is not on screen, the first press scrolls the lyrics to it and
	changes nothing. Press the button again to apply the fix you can now see.
</p>

<p>
	A line then appears where you pressed: under the list in the <strong>Review</strong> tab, or under
	the lyrics when the fix came from a popover. It says what was applied, names each line that
	changed, and offers <strong>Undo</strong>. Press a line number to see that line in the lyrics. The
	line stays until your next edit, and comes back if you redo the fix.
</p>

<p>
	From the keyboard, <Keys combo="Mod-." /> opens the nearest finding that has a fix, with its fix button
	focused. Press <Keys combo="Mod-." /> again to apply it.
</p>

<p>Some findings need a choice rather than a replacement, so they carry a different button:</p>

<ul>
	<li><strong>Choose header</strong> opens the section header picker.</li>
	<li><strong>Assign section performers</strong> opens the performer picker.</li>
	<li><strong>Manage linking</strong> opens the link review over the lyrics.</li>
	<li><strong>Set language to …</strong> changes the 'scribe's lyric language.</li>
</ul>

<p>A finding with no button explains what to change, and leaves the change to you.</p>

<h2 id="batch">Fix every occurrence</h2>

<p>
	When the same fix applies in several places, a second button appears beside it with the count. It
	applies that exact change, from that check, as one step you can undo. Point at it, or focus it, and
	the lyrics preview every place it would change.
</p>

<ul>
	<li>
		<strong>Fix all 3</strong> is a fix that was reviewed as safe to apply without looking at each
		place. It reaches every place in the list, from a decision in the <strong>Review</strong> tab or
		from a popover in the lyrics.
	</li>
	<li>
		<strong>Apply to all 3</strong> is a fix that needs your judgment. Only an open decision in the
		<strong>Review</strong> tab offers it, because that is where every line it would change is listed
		with its change.
	</li>
</ul>

<p>
	Each listed line has a tick. Untick a line to leave it out, and the button counts what is left,
	such as <strong>Apply to 2</strong>. Press a line to see its place in the lyrics.
</p>

<p>
	Afterwards the same line under the list names every line the batch changed. A long batch shows
	the first three, and <strong>and 5 more</strong> lists the rest.
</p>

<p>
	At the top of the <strong>Review</strong> tab, <strong>Fix … issues automatically</strong> applies
	every such fix in the list at once. Its count is the number of places it changes. The note beside it
	says how many of the list's decisions those places are in, such as <strong
		>in 9 of 46 decisions</strong
	>.
</p>

<p>
	To see what it will do before you press, point at the button or move the keyboard's focus to it.
	The lyrics preview every change, and the decisions it settles are outlined in the list. Afterwards
	the line under the list says how many issues were fixed and which lines changed, with <strong
		>Undo</strong
	>. A fix can raise a new finding of its own, so the list may still have something for you.
</p>

<p>
	It uses only fixes that were reviewed as safe to apply without looking at each one. Findings you
	have hidden with the chips are left alone.
</p>

<h2 id="ignore">Ignore a finding</h2>

<p>
	If a finding is wrong for this song, press <strong>Ignore</strong>. It disappears for this 'scribe
	only, and a message offers <strong>Undo</strong>. In a decision with several places, Ignore sets
	aside only the place that is open.
</p>

<p>
	An ignored finding stays hidden even if you delete the text and type it again later. Other
	'scribes still show it.
</p>

<p>Some findings ask a question instead, and answering it hides the finding in the same way:</p>

<ul>
	<li><strong>It's correct</strong>, for a custom section header you meant to use.</li>
	<li><strong>It really is unintelligible</strong>, for an unknown-lyric marker.</li>
	<li><strong>The performer is unknown</strong>, for a styled voice you cannot name.</li>
</ul>

<p>
	To bring one back, open the ignored list at the foot of the <strong>Review</strong> tab (it reads,
	for example, “2 diagnostics ignored”). Each entry shows where it is, and <strong>Restore</strong> returns
	it to the list.
</p>

<h2 id="grammar">Grammar and spelling</h2>

<p>
	For English lyrics, LyricLint also checks spelling and grammar with Harper, a proofreader that
	runs in your browser. Your lyrics are not sent anywhere for this.
</p>

<DocsFigure
	name="workbench-harper"
	alt="The line 'I has counted every streetlight' has a wavy underline. Hovering opens a Harper suggestion that explains the grammar mistake and asks you to review it in context. The preview strikes out 'has' and adds 'have'. Pressing Replace with have fixes the line and removes the underline."
/>

<p>
	Lyrics bend grammar on purpose, so every Harper finding is a <strong>Suggestion</strong> and cites
	Harper as its source. Harper findings are listed after LyricLint's own, and <strong
		>Fix … issues automatically</strong
	> never applies their fixes.
</p>

<p>Harper is tuned for lyrics:</p>

<ul>
	<li>Names on the roster count as known words.</li>
	<li>Dropped endings written with an apostrophe, such as <code>runnin'</code>, are left alone.</li>
	<li>
		Checks that would contradict Genius conventions, such as censoring words or regional spellings,
		are off.
	</li>
	<li>Where one of LyricLint's own checks covers the same words, only that finding shows.</li>
</ul>

<p>
	To turn it off, switch off <strong>Grammar checking</strong> in <a
		href={resolve('docs/preferences/')}>Preferences</a
	>. The switch appears while the lyric language is English.
</p>
