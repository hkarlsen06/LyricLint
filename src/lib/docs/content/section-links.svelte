<script lang="ts">
	import { resolve } from '$app/paths';
	import DocsFigure from '#lib/ui/docs/DocsFigure.svelte';
	import Keys from '#lib/ui/docs/Keys.svelte';
	import * as Accordion from '#lib/ui/primitives/accordion/index.js';
</script>

<h2 id="link">Link repeated sections</h2>

<p>
	A chorus usually comes back with the same words. Linking its copies means a correction typed in
	one reaches the others, so no copy is left with the old spelling.
</p>

<ol>
	<li>Open the <strong>Linking</strong> tab in the right panel.</li>
	<li>
		Under <strong>Available to link</strong>, find the repeated sections. A line under them says how
		the copies compare, such as “3 choruses, 2 lines differ”.
	</li>
	<li>Press <strong>Review and link</strong>. The link review opens over the lyrics.</li>
	<li>
		Press the button at the bottom of the review. It names what it will do, such as “Link 3
		choruses”.
	</li>
</ol>

<p>
	When the copies are already identical there is nothing to review, so the set carries a
	<strong>Link</strong> button instead, and one press links them.
</p>

<p>
	LyricLint also notices repeats on its own. When the same part appears more than once, the
	suggestion <strong>Link these repeats so one correction reaches them all.</strong> carries a
	<strong>Manage linking</strong> button that opens the same review.
</p>

<p>
	Only sections whose lyrics are copies of each other are offered. Two verses with different words
	are not listed.
</p>

<h2 id="review">Review where copies differ</h2>

<p>
	The review shows the copies as one lyric. A line every copy shares appears once. A line that
	differs lists each wording, with the sections that sing it beside it and the differing words
	highlighted.
</p>

<DocsFigure
	name="docs-link-review"
	alt="The link review for three choruses, open over the lyrics. Two lines list two wordings each, with the choruses that sing them, and the line all three share appears once. One wording is marked Using, the other shows lion struck out and line put in, and the button reads Change 1 line and link."
/>

<p>
	Linking never changes lyrics by itself. Copies that are sung a little differently keep their
	differences, and only the words they share are tied together. To make every copy read the same on
	a line, press <strong>Use</strong> beside the wording you want. The button changes to
	<strong>✓ Using</strong>, and the other wordings show what will be removed and added. Press it
	again to take the choice back.
</p>

<p>
	Nothing is written until you press the button at the bottom, and it always says what the press
	will do: “Link 3 choruses” while no wording is chosen, “Change 1 line and link” once one is. The
	sentence beside it counts the lines that differ and the ones that will change.
	<Keys combo="Mod-Enter" /> presses the button from anywhere in the review. <strong>Cancel</strong>,
	the close button, <Keys combo="Escape" />, or a press outside the review closes it and changes
	nothing.
</p>

<p>
	Each section has a tick box at the top of the review. Copies of the same part start ticked.
	Sections that only share some of the lyrics, such as an intro that quotes the chorus, follow
	<strong>Also similar:</strong> and start unticked.
</p>

<p>
	You can write a chorus once, add empty <code>[Chorus]</code> headers where it repeats, and link
	them. The review says which sections have no lyrics yet, and its button reads
	<strong>Fill … and link</strong>, such as “Fill Chorus 2 and link”. Pressing it copies the written
	chorus into the empty ones. Where the written copies differ from each other, the review asks whose
	lyrics to fill with.
</p>

<p>
	After a review that changed lyrics, the <strong>Linking</strong> tab says what happened under its
	heading, such as “Linked 3 choruses. Changed 1 line.”, with <strong>Line</strong> buttons that take
	you to the changed lines and an <strong>Undo</strong> button. A notification says the same and has
	its own <strong>Undo</strong>. The note in the tab stays until the lyrics change again.
</p>

<p>
	A review is one step however much it did. One undo, from either button or with
	<Keys combo="Mod-z" /> in the lyrics, restores the lyrics and the links together.
</p>

<h2 id="mirror">Edits reach every copy</h2>

<p>
	Type in a linked section and the same change appears in every copy that shares those words. The
	whole change is one step, so a single undo takes it back everywhere.
</p>

<DocsFigure
	name="docs-section-links"
	alt="A word is corrected in the first of two linked choruses, and the same correction appears in the second chorus as it is typed."
/>

<p>
	A linked header carries two small buttons after its closing bracket. While the cursor is in that
	section, a note beside them says where your next edit will land:
</p>

<ul>
	<li><strong>Also edits …</strong> names the copies that will change with this one.</li>
	<li>
		<strong>Only this section</strong> means the cursor is in words this copy does not share, such as
		an ad-lib only sung here.
	</li>
	<li>
		<strong>Typing also edits …</strong> appears where deleting would reach different copies than
		typing. The key that differs is shown beside the note with the copies it reaches, such as
		<kbd>Delete</kbd> also edits Chorus 2.
	</li>
</ul>

<p>
	When the header has scrolled out of view, the same note stays on screen in a bar at the top of the
	lyrics, with the section's name in front of it. The bar lies over the lyrics and moves none of
	them.
</p>

<p>The lyrics of the section you are in are underlined to show what is shared:</p>

<ul>
	<li>A solid line marks words every copy shares. An edit there reaches all of them.</li>
	<li>A dashed line marks words only some copies share.</li>
	<li>
		A dotted line marks words that belong to one copy only. It is drawn in every linked section,
		wherever the cursor is.
	</li>
</ul>

<p>The underlines are decoration and are never copied.</p>

<p>
	Assigning a performer to shared words applies to the linked copies too. The performer picker says
	which ones before you apply, for example <strong>Also changes Chorus 2 and Outro</strong>. Turn on
	<strong>Only this section</strong> beside that line when this copy is sung differently. See
	<a href={resolve('docs/performers/')}>Performers</a>.
</p>

<Accordion.Root type="multiple">
	<Accordion.Item value="adlib">
		<Accordion.Trigger>What happens to an ad-lib that only one chorus has?</Accordion.Trigger>
		<Accordion.Content>
			<p>
				It stays in that chorus. Linking ties the words the copies share and leaves each copy's own
				words where they are.
			</p>
		</Accordion.Content>
	</Accordion.Item>
	<Accordion.Item value="delete-header">
		<Accordion.Trigger>What if I delete a linked section's header?</Accordion.Trigger>
		<Accordion.Content>
			<p>
				That section leaves the link, and its lyrics stay as they are. A link needs at least two
				sections, so deleting one header of a pair ends it.
			</p>
		</Accordion.Content>
	</Accordion.Item>
	<Accordion.Item value="undo">
		<Accordion.Trigger>Does undo reverse the change in every copy?</Accordion.Trigger>
		<Accordion.Content>
			<p>Yes. An edit and the copies it updated are one step, so one undo reverses all of them.</p>
		</Accordion.Content>
	</Accordion.Item>
</Accordion.Root>

<h2 id="receipt">See what an edit changed</h2>

<p>
	After an edit that reached other copies, a note beside the line you edited says so, such as “Also
	changed Chorus 2 and Chorus 3”. It appears once for a run of typing, and also after a deletion or
	a paste. It has three kinds of button:
</p>

<ul>
	<li>
		A <strong>Line</strong> button for each copy scrolls to the line that changed there. The cursor
		stays where you were typing.
	</li>
	<li>
		<strong>Keep only here</strong>, or <Keys combo="Ctrl-Alt-h" />, takes the change back out of the
		other copies and keeps it where you typed it. Those words then belong to that copy only, so
		typing on does not reach the others. The note changes to “Kept only in Chorus 1”.
	</li>
	<li><strong>Undo</strong> reverses the edit in every copy.</li>
</ul>

<p>
	The note stays while you move the cursor or scroll, and goes when you edit somewhere else. When
	there is no room beside the line, or the line has scrolled away, the note moves to the bar at the
	top of the lyrics.
</p>

<p>
	Each line the edit changed in another copy gets a dot before its line number, so scrolling to a
	copy shows what moved. The dots stay until you copy or export the lyrics. Undo and
	<strong>Keep only here</strong> remove the dots of the edit they take back.
</p>

<h2 id="one-copy">Change one copy only</h2>

<p>
	Sometimes one chorus really is sung differently. To change that copy without touching the others:
</p>

<ol>
	<li>Put the cursor in the linked section you want to change.</li>
	<li>
		Press <Keys combo="Mod-Shift-l" />, or press the pencil button after the section's header (its
		name is <strong>Edit this section only</strong>).
	</li>
	<li>
		The header now reads <strong>Editing this section only</strong>. Everything you type in that
		section stays there.
	</li>
	<li>Press <Keys combo="Mod-Shift-l" /> or the pencil button again when you are done.</li>
</ol>

<p>
	Moving the cursor elsewhere does not turn the mode off. When no audio is attached, <Keys
		combo="Escape"
	/> also turns it off; with audio attached, <Keys combo="Escape" /> controls playback instead.
</p>

<p>
	The words you changed stay separate afterwards, and the rest of the section goes back to updating
	its linked copies.
</p>

<p>
	For a change you have already typed, <strong>Keep only here</strong> does the same without the
	mode. See <a href="#receipt">See what an edit changed</a>.
</p>

<p>
	On a phone, the bar above the lyrics names the section and counts what your next edit reaches,
	such as “Editing 3 choruses”. Tap it to choose between
	<strong>Edit linked sections together</strong> and <strong>Edit this section only</strong>, or to
	open <strong>Manage linking</strong>.
</p>

<h2 id="manage">Manage a link</h2>

<p>
	The <strong>Linking</strong> tab lists <strong>Linked sections</strong> first, then sections that are
	<strong>Available to link</strong>. Each set names its sections, and a <strong>Line</strong> button
	beside each one takes you to it in the lyrics. A line under each link says how its copies compare,
	such as “Linked: 3 choruses, 2 lines differ”. Lines that differ are not a fault: each copy keeps its
	own wording until you choose one.
</p>

<p>
	To change a link, press <strong>Manage</strong> on it, or press the link button after a linked
	section's header. The review opens on that link:
</p>

<ul>
	<li>Untick a section to unlink it.</li>
	<li>
		Tick an unlinked section to add it. When a copy of the same part is not in the link yet, the
		<strong>Linking</strong> tab offers it by name, such as <strong>Add Chorus 4</strong>, and opens the
		review with it ticked.
	</li>
	<li>
		Similar sections that already form another link share one tick box, marked
		<strong>Linked together</strong>. Ticking it combines the two links.
	</li>
	<li><strong>Unlink all</strong> ends the link in one press.</li>
	<li>
		<strong>Use</strong> works as it does when you first link: it makes a line that still differs read
		the same in every copy.
	</li>
</ul>

<p>
	The button at the bottom names what is pending, such as “Unlink Chorus 2”, “Add Chorus 4” or
	“Change 1 line”, and reads <strong>Apply changes</strong> when there is more than one kind of
	change. With nothing pending it reads <strong>Done</strong> and closes the review. Unlinking keeps
	every section's lyrics as written.
</p>

<p>
	If copies you edited separately match again, <strong>Link matching lyrics again</strong> appears
	under the lyrics in the review. It shows the lyrics it would reconnect, and
	<strong>Link these lyrics again</strong> ties them without changing any words.
</p>

<p>
	When you open a link from the link button after its header, the review also has a switch named for
	that section, such as <strong>Edit Chorus 1 only</strong>. It is the same setting as the pencil
	button.
</p>

<h2 id="musixmatch">Linking in a Musixmatch 'scribe</h2>

<p>
	A Musixmatch 'scribe has no headers. A section there is a stanza with a tag, and linking works the
	same way once the stanzas that repeat are tagged:
</p>

<ul>
	<li>
		Sections are named by their tag and their place among it, such as <strong>Chorus 1</strong>,
		<strong>Chorus 2</strong> and <strong>Chorus 3</strong>. The <strong>Linking</strong> tab offers
		them as one set under <strong>Available to link</strong>, with the same
		<strong>Link</strong>, <strong>Review and link</strong> and <strong>Manage</strong> buttons.
	</li>
	<li>
		A link reaches a tagged stanza and ends at the blank line that ends it. An untagged stanza
		below it belongs to no section, so nothing typed elsewhere changes it.
	</li>
	<li>
		A stanza that repeats but has no tag is listed under
		<strong>Repeats without a tag</strong>. <strong>Tag as Chorus</strong> gives it the tag of the
		stanza it repeats, and <strong>Tag sections in Song</strong> opens the tab where every tag is
		set.
	</li>
	<li>
		In the lyrics, the rule above a section that has a copy carries <strong>Link repeats</strong>.
		Once linked it shows a link button, a pencil button and the word <strong>Linked</strong>. The
		link button opens the review for that section, where unticking a section unlinks it, and the
		pencil button is <strong>Edit this section only</strong>.
	</li>
	<li>
		While the cursor is in a linked section, its rule says where your next edit will land in
		place of <strong>Linked</strong>, in the words a header uses: <strong>Also edits …</strong>,
		<strong>Only this section</strong>, or <strong>Typing also edits …</strong> with the key that
		differs. See <a href="#mirror">Edits reach every copy</a>. When the rule has scrolled out of
		view, the bar at the top of the lyrics says it, and the same underlines show what is shared.
	</li>
	<li>
		An edit that reached other copies leaves the same note, the same dots before the changed
		lines and the same <strong>Keep only here</strong>. See
		<a href="#receipt">See what an edit changed</a>. One thing differs: a letter typed exactly
		where kept words end can reach the copies again. The rule says what the next edit reaches
		before you type it.
	</li>
	<li>
		<strong>Review</strong> suggests the link as well, under <strong>Retained details</strong>,
		with a <strong>Review and link</strong> button.
	</li>
</ul>
