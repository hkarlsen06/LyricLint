/**
 * A UTF-16 code-unit offset into the canonical document string.
 *
 * This is the same indexing scheme used by JavaScript strings and CodeMirror.
 */
export type Offset = number;

/** A half-open UTF-16 range whose `from` is inclusive and `to` is exclusive. */
export interface TextRange {
	from: Offset;
	to: Offset;
}

/** One of the four section-local Genius performer differentiation styles. */
export type StyleSlot = 1 | 2 | 3 | 4;

/** The line ending that followed a parsed physical line. */
export type LineEndingKind = 'lf' | 'crlf' | 'cr' | 'none';

/** An exact ampersand whose meaning requires roster-aware interpretation. */
export interface AmbiguousAmpersand extends TextRange {
	raw: '&';
}

/**
 * A losslessly parsed performer-legend candidate.
 *
 * `rawNameText` is never normalized. Ampersands within the same style run are
 * retained in the name and exposed separately for roster-aware resolution.
 */
export interface LegendVoiceGroup extends TextRange {
	styleSlot: StyleSlot;
	raw: string;
	rawNameText: string;
	nameRange: TextRange;
	ambiguousAmpersands: AmbiguousAmpersand[];
	markupSupported: boolean;
	separatorBefore?: string;
}

/**
 * A resolved section-local voice group.
 *
 * Joint performers share one group and therefore consume one style slot.
 */
export interface VoiceGroup {
	id: string;
	performerIds: string[];
	styleSlot: StyleSlot;
	rawNameText?: string;
	sourceRange?: TextRange;
	ambiguousAmpersands?: AmbiguousAmpersand[];
}

/**
 * A canonical supported performer-style wrapper segment within one lyric line.
 *
 * A wrapper may span several physical lines. In that case each affected line
 * receives one segment so line-oriented editor and transform code can reason
 * about the styled content without treating normal multi-line Genius markup as
 * malformed.
 */
export interface SupportedStyleSpan extends TextRange {
	slot: StyleSlot;
	rawTag: string;
	contentFrom: Offset;
	contentTo: Offset;
	closingTag: string;
	continuedFromPreviousLine?: boolean;
	continuesToNextLine?: boolean;
}

/** A literal tag or malformed markup fragment that LyricLint cannot interpret. */
export interface UnsupportedStyleSpan extends TextRange {
	unsupported: true;
	rawTag: string;
	reason: 'unsupported-tag' | 'malformed-markup';
}

/** A supported voice span or an exact unsupported markup fragment. */
export type VoiceSpan = SupportedStyleSpan | UnsupportedStyleSpan;

/** A lyric line and its exact canonical-document ranges. */
export interface LyricLine extends TextRange {
	text: string;
	lineEnding: LineEndingKind;
	lineEndingRange: TextRange;
	styleSpans: VoiceSpan[];
}

/** A parsed bracketed section header, including its raw legend syntax. */
export interface SectionHeader extends TextRange {
	raw: string;
	name: string;
	namePart: string;
	nameRange: TextRange;
	rawNamePart: string;
	ordinal?: number;
	ordinalRange?: TextRange;
	legend?: string;
	legendRange?: TextRange;
	legendGroups: LegendVoiceGroup[];
	closed: boolean;
}

/** A recoverable syntax problem with an exact canonical-document range. */
export interface ParseIssue extends TextRange {
	code: 'unbalanced-section-bracket' | 'unsupported-markup' | 'malformed-markup';
	message: string;
	raw: string;
}

/** A header-delimited or blank-line-delimited portion of the lyric document. */
export interface Section extends TextRange {
	/** Retained boundary identity in a headerless profile projection. */
	conversionSectionId?: string;
	header?: SectionHeader;
	language: string;
	voiceGroups: VoiceGroup[];
	lines: LyricLine[];
}

/**
 * One Genius annotation link in the canonical text: `[fragment](id)`.
 *
 * The fragment is sung lyrics and the wrapper is Genius's own annotation
 * anchor, so the whole span is preserved verbatim, because stripping it from a
 * transcription destroys the annotation on Genius. A fragment may cross line
 * breaks (Genius allows a referent to span lines), which is why annotation
 * recognition has to sit in the parser: the opening line of a multi-line
 * fragment starts with `[` and carries no `]`, exactly the shape of a section
 * header still being typed.
 */
export interface AnnotationSpan extends TextRange {
	/** The sung words inside the brackets, without the delimiters. */
	fragmentRange: TextRange;
	/** The digits inside the trailing parentheses. */
	idRange: TextRange;
	/** The annotation's numeric Genius id. */
	id: number;
}

/** A lossless derived view of the canonical lyric string. */
export interface ParsedDocument {
	profile?: import('#lib/profiles/types.js').ProfileId;
	text: string;
	sections: Section[];
	syntaxIssues: ParseIssue[];
	annotations: AnnotationSpan[];
}

/** Review status for bundled Genius guideline metadata. */
type SourceReviewStatus = 'reviewed' | 'needs-review' | 'retired';

/**
 * How much standing a source has as Genius transcription policy, highest
 * first. Three signals decide a Genius item's tier. Every annotation's box
 * reads "Genius Annotation" regardless of state, so none of this is in the
 * header. An annotation is unreviewed where it carries the red "This
 * annotation is unreviewed" banner; it is staff-approved where Genius staff
 * appear in its contributor roster (the circle role badge, or an "Accepted
 * by" naming a staff member); a page's own body text carries staff standing
 * only where the track has the verified-by-staff badge. The venue never
 * decides a tier. The rank of who wrote it on Genius does. `staff` is
 * anything Genius staff wrote or touched: a staff-verified page's own text,
 * an annotation with staff among its contributors, or a staff reply in a
 * community discussion; `editorial` is a reviewed (no-banner) annotation with no staff
 * in its roster, wherever it sits, because editors and moderators review them, and
 * their act is the same on every page; `external` is an authority outside
 * Genius (dictionaries, language academies, other platforms' lyric rules,
 * tooling), ranked below editor-reviewed Genius policy because it is
 * authoritative about language rather than about Genius; `community` is the
 * floor. It is ordinary community voice in any venue, with no ranked author and no
 * recorded review: an unreviewed annotation, an unbadged page's own text, an
 * ordinary forum post, or anything whose state is unrecorded. A guidance
 * entry claims the highest tier among the sources that state it, and is
 * promoted by adding the confirming higher-tier source, never by editing the
 * tier alone.
 */
export type SourceAuthority = 'staff' | 'editorial' | 'external' | 'community';

/** Versioned provenance for one bundled Genius guideline source. */
export interface SourceReference {
	id: string;
	/** Platform sources retain their own standing, separate from Genius's author-role ladder. */
	platform?: 'genius' | 'musixmatch';
	platformStanding?: 'official' | 'community';
	url: string;
	annotationId?: number;
	pageTitle: string;
	sectionTitle: string;
	retrievedAt: string;
	lastVerifiedAt: string;
	contentHash?: string;
	reviewStatus: SourceReviewStatus;
	authority: SourceAuthority;
}

/** Diagnostic importance, ordered from errors through manual review. */
export type Severity = 'error' | 'warning' | 'suggestion' | 'manual-review';

/** Shared severity priority; consumers keep their distinct secondary sorts. */
export const severityRank = {
	error: 0,
	warning: 1,
	suggestion: 2,
	'manual-review': 3
} satisfies Record<Severity, number>;

/** Whether a rule's fixes can be applied directly, previewed, or not offered. */
export type Fixability = 'safe' | 'preview' | 'none';

/** One replacement against a half-open range in a single base document. */
export interface TextEdit extends TextRange {
	insert: string;
}

/** A serializable contiguous editor selection. */
export interface SerializedSelection {
	anchor: Offset;
	head: Offset;
}

/** A validated set of edits that must be dispatched as one editor transaction. */
export interface AtomicDocumentEdit {
	baseRevision: number;
	edits: TextEdit[];
	selectionAfter?: SerializedSelection;
	/**
	 * Where the audio stood when the first edit wrote its `[?]`, for an edit
	 * that is that marker. The editor keeps the moment with the marker.
	 */
	heardAt?: number;
}

/** A labeled safe or preview-only diagnostic fix. */
export interface DiagnosticFix {
	kind: Exclude<Fixability, 'none'>;
	label: string;
	edit: AtomicDocumentEdit;
}

/** A language inferred from the document that the shell can select directly. */
interface DetectedDiagnosticLanguage {
	tag: string;
	displayName: string;
}

/**
 * When a finding's answer stops being able to change from typing.
 *
 * A rule runs against a whole parsed document on every keystroke, so a document
 * mid-composition is linted as if it were finished, and for most of what this
 * catalog checks, that is a claim the text to the right of the caret is about to
 * refute. `[` is an unbalanced bracket for as long as it takes to type `Verse`;
 * `thoug` is one character from `though`; a song has one distinct verse until
 * the second one exists. Every one of those is a card that appears, argues with
 * the transcriber, and retracts itself.
 *
 * The axis is not time and it is not the line. It is how far to the right a
 * change can still reach:
 *
 * - `character`: a fact about text already committed, whose *message* as well as
 *   whose existence is settled. Drawn at once, wherever the caret is.
 * - `caret`: provisional while the caret is on its line, typing or not. Every
 *   space between two words is trailing whitespace for a moment, and a
 *   transcriber pausing to listen must not be told about the one they are
 *   standing in.
 * - `line`: the rule reads a whole line, so its answer is provisional while that
 *   line is being written. This is the default, because most of the catalog
 *   matches words and line shapes. Unlike `caret` it needs live typing as well:
 *   a caret parked at the end of a finished song is not composing anything, and
 *   holding its line forever hides findings from the panel and from the bulk-fix
 *   batch that plans over what is visible.
 * - `document`: the rule is a claim about the shape of the song, which is not
 *   finished until typing stops.
 *
 * `filterForEditorState` is where this is spent; `deferActiveLineTrailingWhitespace`
 * was the one hand-rolled instance of it.
 */
type SettlesOn = 'character' | 'caret' | 'line' | 'document';

/** A source-backed finding against the same revision as its parsed document. */
export interface Diagnostic extends TextRange {
	ruleId: string;
	severity: Severity;
	message: string;
	explanation: string;
	sourceIds: string[];
	/**
	 * Overrides the rule's own tier for this one finding.
	 *
	 * A rule can report findings that settle differently: `text.invisible-characters`
	 * flags a zero-width space, which is wrong the moment it exists, and a trailing
	 * run of spaces, which is only trailing until the next character. Carried on the
	 * diagnostic rather than split into two rules, for the same reason
	 * `presumedCorrect` is.
	 */
	settlesOn?: SettlesOn;
	/** Additional document ranges described by this same finding. */
	relatedRanges?: readonly TextRange[];
	/** Present when resolving the finding means selecting an inferred language. */
	detectedLanguage?: DetectedDiagnosticLanguage;
	/**
	 * The flagged line is a complete Genius header naming a reviewed song part,
	 * so a Musixmatch draft can keep it as a section instead of as lyric text.
	 */
	readableAsSection?: true;
	/**
	 * The finding is a guess about intent whose likeliest answer is that the text
	 * is already right, so a shell leads with accepting it rather than with the
	 * change. It is carried here rather than read off the rule id because a rule
	 * can report both kinds (a fact about the text and a question about how it
	 * was sung), and only the rule knows which of its findings is which. No
	 * catalog rule sets it today; the last producer, `adlib.parentheses`'s wrap
	 * offer, was retired because its guess was wrong about as often as it was
	 * right even with the accepting answer leading.
	 */
	presumedCorrect?: true;
	/**
	 * What a per-occurrence ignore keys on in place of the flagged text.
	 *
	 * Set when the finding is about a thing the flagged text only evidences:
	 * `performer.inline-mismatch` flags the first styled span of an unnamed
	 * voice, but its claim is about the voice, not the words it happens to sing
	 * there. Keyed on the lyrics, an acceptance died on the next edit inside
	 * the tags and the card asked its question again; keyed on this, it names
	 * what was actually answered and survives the lyrics changing under it.
	 */
	identityText?: string;
	/**
	 * The check is LyricLint's own reading of its cited sources rather than a
	 * claim they state directly, so the meta line marks the interpretation as
	 * ours before citing what it reads. Carried onto the finding by
	 * `diagnostic()` from the rule's own declaration, the way `settlesOn` is.
	 */
	derivation?: true;
	/**
	 * Labeled fixes for this diagnostic. Only `kind: 'safe'` fixes are eligible
	 * for bulk application; `preview` fixes require explicit confirmation. Each
	 * fix carries one atomic edit so it applies as a single undoable transaction.
	 */
	fixes?: DiagnosticFix[];
}

/** Immutable inputs made available to framework-independent lint rules. */
/** A currently eligible authored fact, mapped from validated model ownership to this text. */
export interface ConfirmedRuleFact extends TextRange {
	kind: 'quantity' | 'instrumental-interval';
	profile: 'genius' | 'musixmatch';
	language: string;
	text: string;
	decisionId: string;
}

export interface RuleContext {
	/** Omitted for legacy callers, whose transcription conventions remain Genius. */
	profile?: 'genius' | 'musixmatch';
	/** Content purpose is authored metadata, never inferred from script or section names. */
	contentKind?: 'original' | 'translation' | 'romanization' | 'unknown';
	/** Explicit language spans in the active projection; outside them uses language. */
	languageRanges?: readonly (TextRange & { language: string })[];
	/** Semantic confirmation only; it never suppresses unrelated spelling or layout checks. */
	confirmedFacts?: readonly ConfirmedRuleFact[];
	language: string;
	performers: readonly PerformerRecord[];
	sources: ReadonlyMap<string, SourceReference>;
	ruleSetVersion: string;
	/**
	 * Revision of the snapshot the rules run against. Fix edits must carry this
	 * as their `baseRevision` so stale fixes are rejected instead of misapplied.
	 */
	revision: number;
}

/** A versioned, source-backed lint rule. */
export interface RuleDefinition {
	id: string;
	version: number;
	defaultSeverity: Severity;
	sourceIds: string[];
	fixability?: Fixability;
	/**
	 * How far right a change can still reach and alter this rule's answer.
	 *
	 * Defaults to `line`, which is the safe reading: a rule that matches a word or
	 * a line shape is provisional until the caret leaves. Declare `character` only
	 * where a finding is about text that cannot be extended into something else,
	 * and `document` where the rule is a claim about the whole song.
	 */
	settlesOn?: SettlesOn;
	/**
	 * The rule is LyricLint's own reading of its sources, not a convention they
	 * state directly, the set `docs/rules.md` names in its Policy section. Every
	 * finding it reports carries the flag, so the surfaces can say whose ruling
	 * it is without re-deriving the list from rule ids.
	 */
	derivation?: true;
	check(document: ParsedDocument, context: RuleContext): Diagnostic[];
}

/** Metadata identifying a bundled, reviewed rule-set snapshot. */
export interface RuleSetManifest {
	version: string;
	publishedAt: string;
	sourceIds: string[];
	ruleIds: string[];
}

/** Stable opaque performer identifier. */
export type PerformerId = string;

/** Stable accessible palette identifier stored with a draft. */
export type PerformerColorId = string;

/** Stable identity key for one ordered roster-independent voice group. */
export type VoiceGroupKey = string;

/** One exact performer identity in a draft-local roster. */
export interface PerformerRecord {
	id: PerformerId;
	displayName: string;
	normalizedKey: string;
	aliases: string[];
	colorId: PerformerColorId;
	order: number;
}

/** Only identities changed by one explicit document action; unrelated roster rows survive undo. */
export interface PerformerRecordDelta {
	before: readonly PerformerRecord[];
	after: readonly PerformerRecord[];
}

/** A locally persisted lyric draft. All dates are ISO strings. */
export interface DraftRecord {
	writing?: import('../persistence/writing.js').DraftWriting;
	/** Lossless profile state. Absence identifies a legacy Genius draft. */
	conversion?: import('../persistence/conversion.js').ConversionEnvelope;
	/** Latest visible input retained when reconciliation cannot safely update the model. */
	conversionRecovery?: import('../persistence/conversion.js').ConversionRecovery;
	/** Exact text retained from an unreadable model, including inputs beyond engine limits. */
	originalRecovery?: import('../persistence/conversion.js').OriginalRecovery;
	/** Storage compare-and-save generation, independent of editor undo revisions. */
	storageGeneration?: number;
	/** Idempotent autosave identity, including interrupted departure checkpoints. */
	storageWriteId?: string;
	/** The Genius page this transcription belongs to, independent of attached audio. */
	geniusUrl?: string;
	id: string;
	title: string;
	text: string;
	originalText?: string;
	language: string;
	performers: PerformerRecord[];
	createdAt: string;
	updatedAt: string;
	ruleSetVersion: string;
	editorSelection?: SerializedSelection;
	/**
	 * Lines tied to moments in the audio they were transcribed from.
	 *
	 * On the draft rather than beside the attached audio, because an anchor
	 * describes a *line*: it is written by typing, it moves when the text moves,
	 * and it is saved by the same autosave that saves the words. Keeping it here
	 * also means a duplicated draft keeps its anchors, and detaching the audio
	 * does not throw away work that is still correct for the same song.
	 *
	 * Plain JSON, so `copyDraft` and `exportDraft` are undisturbed.
	 */
	lineAnchors?: LineAnchor[];
	/**
	 * Where the audio stood when each `[?]` was written with the audio playing
	 * along, so the gap can be found again in the song. Absent when none is known.
	 */
	unclearMarks?: UnclearMark[];
	/**
	 * Repeated sections the user has tied together, so editing one edits them all.
	 *
	 * On the draft for the same reason the anchors are: a link describes *lines* of
	 * this document, it moves when they move, and it is saved by the autosave that
	 * saves the words.
	 */
	sectionLinks?: SectionLink[];
	/**
	 * The Genius page's lyrics as the user pasted them into the Compare dialog,
	 * stamped with when, persisted so a review session survives a reload, and
	 * dated so the dialog can state the baseline's age instead of letting a
	 * review run silently against a page that has moved on.
	 *
	 * Not `originalText`, which preserves this draft's own bytes as they first
	 * arrived: this is somebody else's page, pasted only to be compared against.
	 */
	compareBaseline?: CompareBaselineRecord;
}

/** The Compare dialog's pasted page text and the moment it was pasted. */
export interface CompareBaselineRecord {
	text: string;
	/** ISO timestamp of the paste, for stating the baseline's age. */
	pastedAt: string;
}

/**
 * Two or more sections of the same kind that are kept in step, apart from the
 * words they are each allowed to sing their own way.
 *
 * Written down as header line numbers rather than offsets, exactly as
 * `LineAnchor` is and for the same reason: an offset shifts on every keystroke
 * earlier in the document, while a line keeps its identity through anything
 * typed inside it. Inside the editor the live truth is a mapped range over each
 * header line; this is only how it is written down.
 */
export interface SectionLink {
	/** 1-based header lines, in document order. Fewer than two is not a link. */
	lines: number[];
	/**
	 * Every run of every member that is deliberately not kept in step, in
	 * document order.
	 *
	 * Flat rather than nested per member, because a run already says which member
	 * it is in by where it sits, and what makes two runs correspond is their
	 * ordinal within their own member, which nesting would have to restate. Two
	 * choruses differing by one line have one run each, and those two are the
	 * same difference.
	 *
	 * Legacy records use these runs as the inverse of shared text. When passages
	 * are present, holes instead cover whole bodies as a safe fallback for older
	 * readers; the passage records alone own synchronization.
	 */
	holes?: LinkHole[];
	/** Presence selects stored passage connections; an empty list means all edits are local. */
	passages?: LinkPassageRecord[];
	/** Explicit local edits that must not be rediscovered when membership grows. */
	detached?: LinkPassageOccurrence[];
}

/**
 * One run of one section that its link leaves alone, as a line and a column at
 * each end.
 *
 * A column as well as a line, because a difference can be part of a line
 * (`there tonight` against `there again`), which is the case the whole feature
 * was rebuilt for. Zero width is meaningful and is kept: it is where one copy
 * simply has nothing, and it is where the words the other copy has go.
 */
export interface LinkHole {
	/** 1-based line the run starts on. */
	line: number;
	/** Characters into that line. */
	column: number;
	/** 1-based line the run ends on, the same line for a run inside one. */
	endLine: number;
	/** Characters into the ending line. */
	endColumn: number;
}

/** A stored connection between identical text in two or more section bodies. */
export interface LinkPassageRecord {
	members: LinkPassageOccurrence[];
}

/** A passage's document coordinates and the header owning it. */
export interface LinkPassageOccurrence extends LinkHole {
	headerLine: number;
}

/**
 * One difference inside a link group, with each member's own wording for the
 * Linking panel comparison.
 */
export interface LinkDifference {
	/** Position in the group's shape, which is what an answer names. */
	index: number;
	/** One entry per member, in document order, however it reads today. */
	wordings: LinkWording[];
}

/**
 * One copy's version of one difference, with the shared runs either side. The
 * panel groups copies whose `text` is identical and clips the adjacent shared
 * runs to readable context, so only the real alternatives repeat.
 */
interface LinkWording {
	headerFrom: number;
	/** Absolute document offset of the divergent run, including an empty run. */
	from: number;
	/** The divergent run itself. Empty where this copy has nothing there. */
	text: string;
	/** Shared text before it, back to the preceding difference or body start. */
	before: string;
	/** Shared text after it, through the next difference or body end. */
	after: string;
}

/** What the user answered in the Linking panel. */
export interface LinkConnectionPreview {
	text: string;
	from: number;
	headers: number[];
	/** At least one occurrence gains a connection it does not currently have. */
	added: boolean;
}

export interface SectionLinkChoice {
	/** The sections to tie together, the one the card was opened from first. */
	headers: readonly number[];
	/** Explicitly reconnect reviewed matching passages without changing lyrics. */
	refreshConnections?: boolean;
	/**
	 * Per difference of the resulting shape, whether the copies go on keeping
	 * their own words. Omitted keeps every one of them, which is what linking
	 * does on its own. Collapsing one is the destructive answer and has to be
	 * asked for.
	 */
	keepDifferent?: readonly boolean[];
	/** A span of the opened section to set aside as its own, from a selection. */
	makeDifferent?: TextRange;
	/**
	 * Whose words win where a difference is collapsed, as a header offset.
	 *
	 * Any member of the group, not necessarily the one the card was opened from:
	 * noticing that the *third* chorus has the wording you meant to keep is the
	 * ordinary case, and hard-wiring the opened section would make the repair
	 * "close the card, open it again from the right copy". Defaults to the opened
	 * section. Only a wholly empty source falls back to a populated peer.
	 */
	replaceFrom?: number;
	/** Explicit winners for individual differences, overriding the group-wide choice. */
	replaceFromByDifference?: readonly (number | undefined)[];
	/**
	 * Line-level answers from the review dialog (`core/link-compare.ts`).
	 *
	 * Each makes every listed range read `text` and joins those ranges as one
	 * connection. The ranges are in the document the dialog was reading, one per
	 * member that has the line; a member whose range already reads `text` is
	 * joined without being rewritten.
	 */
	unify?: readonly LinkUnification[];
	/**
	 * Wholly empty members that take another member's lyrics, as that member
	 * reads once `unify` has been applied. A member with lyrics is never filled.
	 */
	fills?: readonly { header: number; from: number }[];
	/**
	 * Members that leave their group in the same action, lyrics untouched.
	 * Naming them is what tells an unticked member of the group being managed
	 * apart from a section that was simply never part of it.
	 */
	unlink?: readonly number[];
}

/** One line made to read the same in every member that has it. */
export interface LinkUnification {
	text: string;
	ranges: readonly (TextRange & { header: number })[];
}

/** In-memory list metadata and search text, never persisted as a separate record. */
export interface DraftSummary {
	id: string;
	title: string;
	language: string;
	createdAt: string;
	updatedAt: string;
	/** Opening lyric text, derived for lists only; never persisted on a draft. */
	lyricPreview?: string;
	/** Complete document text for list search, including lines beyond the preview. */
	searchText?: string;
	/** The format the draft is written in, derived for lists so two versions of a song tell apart. */
	profile: 'genius' | 'musixmatch';
	/** The draft carries an edited export in the other format. */
	exported?: true;
}

/** A revision-tagged, serializable draft state accepted by autosave. */
export interface AutosaveSnapshot {
	revision: number;
	draft: DraftRecord;
}

/** Application metadata persisted separately from lyric drafts. */
export interface AppMetadataRecord {
	key: string;
	value: string;
	updatedAt: string;
}

/** Policy used by a language pack when evaluating section headers. */
export type HeaderPolicy = 'localized' | 'english-preferred' | 'contextual' | 'unreviewed';

/** Reviewed spellings for one semantic section-header concept. */
export interface HeaderVocabulary {
	semanticPart: string;
	terms: string[];
}

/** One untrusted language-to-annotation entry from the source inventory. */
export interface LanguageInventoryEntry {
	language: string;
	annotationId: number;
}

/** A source-backed language header vocabulary or non-enforcing fallback. */
export interface LanguagePack {
	tag: string;
	displayName: string;
	policy: HeaderPolicy;
	headers: HeaderVocabulary[];
	sourceIds: string[];
	reviewed: boolean;
}

/** Read-only operations required from a draft-local performer roster. */
export interface PerformerRoster {
	list(): readonly PerformerRecord[];
	get(id: PerformerId): PerformerRecord | undefined;
	findExact(displayNameOrAlias: string): PerformerRecord | undefined;
}

/** A non-destructive possible match discovered while importing performer names. */
export interface ImportSuggestion {
	importedName: string;
	importedRange: TextRange;
	performerId: PerformerId;
	reason: 'case' | 'normalized-key' | 'alias';
}

/** Inputs for assigning one joint or solo group to an exact text selection. */
export interface AssignmentRequest {
	revision: number;
	text: string;
	document: ParsedDocument;
	selection: SerializedSelection;
	performerIds: PerformerId[];
	roster: readonly PerformerRecord[];
	/**
	 * Who sings the section's unstyled lyrics, written into the plain slot by the
	 * same edit. Without it a first legend group landing in italic is a legend
	 * that does not begin at plain, the state `performer.style-order` flags and
	 * cannot fix, because naming those lyrics is not in the document to be found.
	 * See `assignmentNeedsSectionVoice`.
	 */
	sectionPerformerIds?: readonly PerformerId[];
}

/**
 * Inputs for wrapping a selection as an *unknown* voice: a style slot with no
 * legend entry, applied when a transcriber hears a distinct voice they cannot
 * yet name. The header is never touched. The absence of a legend group is
 * exactly what records the voice as unidentified, and
 * `performer.inline-mismatch` keeps the remaining work visible.
 */
export interface UnknownVoiceRequest {
	revision: number;
	text: string;
	document: ParsedDocument;
	selection: SerializedSelection;
	/**
	 * An existing unaccounted slot to reuse: "the same unknown voice as the
	 * other italic passages". Omitted, the transform allocates the first styled
	 * slot free of both the legend and the section body outside the selection.
	 */
	styleSlot?: StyleSlot;
}

/** One performer group to write into an exact section-local legend slot. */
export interface LegendGroupAssignment {
	styleSlot: StyleSlot;
	performerIds: PerformerId[];
}

/** Inputs for assigning existing styled and plain voices without rewriting lyrics. */
export interface LegendAssignmentRequest {
	revision: number;
	text: string;
	document: ParsedDocument;
	sectionFrom: Offset;
	assignments: LegendGroupAssignment[];
	roster: readonly PerformerRecord[];
	/**
	 * Style slots whose wrappers are stripped from the section body as part of
	 * the same edit, their legend groups dropped with them. This is what lets a
	 * section styled all the way through name its single voice: the slot moves
	 * to plain, so the legend does not start at italic with no plain group
	 * before it. Lyric text itself is preserved. Only the markers go.
	 */
	unwrapSlots?: readonly StyleSlot[];
}

/** A reason a performer or section transformation made no document edit. */
export type AssignmentBlockReason =
	| 'empty-selection'
	| 'whitespace-selection'
	| 'cross-section'
	| 'invalid-range'
	| 'grapheme-boundary'
	| 'too-many-groups';

/** Result of a performer transform, including explicit non-mutating blocks. */
export type AssignmentResult =
	| { status: 'applied'; edit: AtomicDocumentEdit; styleSlot: StyleSlot }
	| { status: 'blocked'; reason: AssignmentBlockReason };

/**
 * Inputs for inserting a header at a section boundary.
 *
 * `sectionFrom` is either the start of an existing headerless section (including
 * an empty `[]` header) or the start of a physical line where a new section is
 * being created. The latter is what lets the editor command work in a blank
 * document and split an already headed section at the caret.
 */
export interface InsertSectionHeaderRequest {
	revision: number;
	text: string;
	document: ParsedDocument;
	sectionFrom: Offset;
	headerName: string;
	ordinal?: number;
	/** Localized terms identifying later headers that share this numbered part. */
	numberedHeaderTerms?: readonly string[];
}

/** Inputs for explicitly removing supported differentiation from one section. */
export interface RemoveDifferentiationRequest {
	revision: number;
	text: string;
	document: ParsedDocument;
	sectionFrom: Offset;
}

/** Result of section-local style allocation without source mutation. */
export type StyleSlotAllocation =
	| { status: 'available'; styleSlot: StyleSlot }
	| { status: 'existing'; styleSlot: StyleSlot }
	| { status: 'unavailable' };

/** Serializable storage boundary for draft creation and lifecycle operations. */
export interface DraftRepository {
	deleteIfUnchanged?(id: string, expectedGeneration: number): Promise<boolean>;
	compareAndSave?(
		draft: DraftRecord,
		expectedGeneration: number,
		sideRecords?: import('#lib/persistence/types.js').DraftSaveSideRecords
	): Promise<import('#lib/persistence/types.js').DraftSaveResult>;
	exportRawDraft?(id: string): Promise<string | undefined>;
	recoverUnreadable?(id: string): Promise<DraftRecord | undefined>;
	list(): Promise<DraftSummary[]>;
	get(id: string): Promise<DraftRecord | undefined>;
	create(draft: DraftRecord): Promise<DraftRecord>;
	save(draft: DraftRecord): Promise<void>;
	rename(id: string, title: string): Promise<void>;
	duplicate(id: string, newId: string): Promise<DraftRecord>;
	delete(id: string): Promise<void>;
	deleteAll(): Promise<void>;
	/**
	 * `unsaved` points at a new draft that has no record yet, so a reload opens a
	 * blank draft under that id instead of the newest saved one.
	 */
	setCurrent(id: string | undefined, options?: { unsaved: true }): Promise<void>;
	getCurrent(): Promise<string | undefined>;
	/** The current id while it still names a new draft that has no record. */
	getUnsavedCurrent(): Promise<string | undefined>;
	getRecentLanguages(): Promise<string[]>;
	/**
	 * A small, durable UI preference, by key.
	 *
	 * A generic pair rather than a method each, because the alternative is two more
	 * methods on this contract every time a control learns to remember itself. It
	 * lives in the same `appMetadata` table as the current draft and the recent
	 * languages, which matters beyond tidiness: that table is what the workspace
	 * backup copies and what `Delete all local data` clears, and a preference kept
	 * in `localStorage` instead would quietly escape both of those promises.
	 */
	getPreference(key: string): Promise<string | undefined>;
	setPreference(key: string, value: string): Promise<void>;
	rememberLanguage(language: string): Promise<void>;
}

/** State exposed by the revision-ordered autosave controller. */
export type AutosaveStatus = 'idle' | 'scheduled' | 'saving' | 'saved' | 'failed';

/** Revision-ordered draft autosave operations. */
export interface AutosaveController {
	schedule(snapshot: AutosaveSnapshot): void;
	flush(): Promise<void>;
	/** The returned callback can restore canceled work when a deletion refuses. */
	cancel(): void | (() => void);
	/** Drop any pending write for one draft so a deleted draft cannot be resurrected. */
	cancelDraft?(draftId: string): void | (() => void);
	status(): AutosaveStatus;
}

/**
 * Draft-and-diagnostic keyed ignore operations, durable per 'scribe.
 *
 * Synchronous on purpose: every reader is synchronous (the panel filters
 * findings against this on every snapshot), so the durable implementation
 * keeps an in-memory mirror and writes through behind it, the way preferences
 * answer at once and persist after.
 */
export interface DraftIgnoreStore {
	/** A workbench returns true when its guarded draft save owns this mutation. */
	setPersistenceHandler?(handler: (draftId: string) => boolean): void;
	isIgnored(draftId: string, diagnosticKey: string): boolean;
	ignore(draftId: string, diagnosticKey: string): void;
	restore(draftId: string, diagnosticKey: string): void;
	list(draftId: string): string[];
	/** Refresh another saved draft before opening it in this session. */
	reloadDraft?(draftId: string): Promise<void>;
	/** false only clears the mirror after the repository already deleted the row. */
	clearDraft(draftId: string, persist?: boolean): void;
}

/** Internally consistent state emitted by the editor boundary. */
export interface EditorSnapshot {
	clipboardReview?: {
		sourceProfile: 'genius' | 'musixmatch';
		from: number;
		to: number;
		previewText: string;
	};
	originalRecovery?: import('#lib/persistence/conversion.js').OriginalRecovery;
	/** One committed lossless document and its selected representation. */
	conversion?: import('#lib/persistence/conversion.js').ConversionEnvelope;
	conversionRecovery?: import('#lib/persistence/conversion.js').ConversionRecovery;
	revision: number;
	text: string;
	selection: SerializedSelection;
	parsed: ParsedDocument;
	diagnostics: Diagnostic[];
	/**
	 * A check has yet to answer for this text: the rule catalog is still
	 * loading, or grammar is still being read. The shell sets it where it folds
	 * the findings in. Absent, `diagnostics` is every answer this text will get
	 * until something asks again, an empty list included. Never persisted.
	 */
	checksPending?: true;
	composing: boolean;
	canUndo: boolean;
	canRedo: boolean;
	/**
	 * Actual editor changes since the preceding emitted document, including all
	 * transactions withheld during composition. View identities may follow these
	 * ranges; fixes still belong to this snapshot's own revision. Never persisted.
	 */
	documentChange?: Pick<AtomicDocumentEdit, 'baseRevision' | 'edits'>;
	/**
	 * This snapshot's document change arrived as one complete edit rather than as
	 * composition: a fix, a bulk fix, an inserted marker or header, a performer
	 * assignment, a whole document replaced.
	 *
	 * The shell cannot infer this and used to guess at it from how much text
	 * changed, which is wrong in both directions: `Fix all 2 · Replace with '`
	 * rewrites two characters in different verses for a net delta of zero, and a
	 * single-occurrence fix inserts one character at the caret exactly as typing
	 * one there would. `dispatchAtomicEdit` has always annotated its transaction
	 * `input.atomic`; this is that annotation reaching the shell, so `settlesOn`
	 * can tell a press from a keystroke instead of estimating.
	 *
	 * Absent on a selection-only snapshot, which changes no text.
	 */
	atomic?: true;
}

/** Shell-safe control surface for the CodeMirror-owned editor. */
/**
 * Where a performer edit stands among linked sections. Sections are named as
 * the Linking panel names them, so `Chorus 2` here is `Chorus 2` there.
 */
export interface LinkedPerformerReach {
	/** Every other section in the link, in document order. */
	peers: string[];
	/** The peers the given edit would rewrite. Absent when no edit was given. */
	reached?: string[];
	/** `Edit this section only` is on for the section, so no edit leaves it. */
	sectionOnly: boolean;
}

export interface EditorHandle {
	applyClipboardReview?(): { ok: true } | { ok: false; message: string };
	prepareInterpretation?(
		sourceProfile: 'genius' | 'musixmatch',
		range: TextRange
	): { ok: true } | { ok: false; message: string };
	dismissClipboardReview?(): void;
	/**
	 * Keep the recognized Genius headers held as lyric lines as this draft's
	 * sections, all of them or only those starting in `within`. `steps` is how
	 * many undos take it back; `kept` counts headers left alone because the
	 * draft already keeps details inside their passage.
	 */
	readGeniusFormatting?(
		within?: TextRange
	):
		| { ok: true; sections: number; steps: number; kept: number }
		| { ok: false; message: string; kept: number };
	/**
	 * Replace a range with lyrics read from a timed file and put their times on
	 * them, as one step of history. A time that would run backwards against the
	 * timed lines around the range is left off; the count of those comes back.
	 */
	seatTimedLyrics?(
		range: TextRange,
		lyrics: { text: string; anchors: readonly LineAnchor[] }
	): { unseated: number };
	/** Commit a roster-only inverse in the same history as retained lyric associations. */
	dispatchPerformerRecords?(
		rosterChanges: PerformerRecordDelta,
		baseRevision: number
	): { ok: true } | { ok: false; message: string };
	isLyricSyncActive?(): boolean;
	isConversionSectionLocal?(sectionId: string): boolean;
	toggleConversionSectionLocal?(sectionId: string): boolean;
	dispatchConversionAction?(
		action: import('#lib/conversion/decisions.js').ConversionAction,
		baseRevision: number,
		rosterChanges?: PerformerRecordDelta
	): { ok: true } | { ok: false; message: string };
	/** Switch representations atomically; a refusal leaves the document intact. */
	switchProfile?(
		profile: 'genius' | 'musixmatch'
	): { ok: true } | { ok: false; message: string; deferred?: true };
	focus(): void;
	getSnapshot(): EditorSnapshot;
	dispatchAtomic(edit: AtomicDocumentEdit, rosterChanges?: PerformerRecordDelta): void;
	/**
	 * Apply a performer assignment across every linked copy of the section at
	 * `anchor`, including the header legend that gives mirrored body markup its
	 * meaning.
	 *
	 * This is deliberately separate from `dispatchAtomic`: the general link
	 * mirror accepts one contiguous body edit only, while a performer assignment
	 * is a validated domain operation that may rewrite a header and several lyric
	 * lines together.
	 *
	 * `options.onlyHere` keeps the edit in its own section: no peer is
	 * rewritten, and what it changed there is recorded as that copy's own
	 * wording in the same undo step.
	 */
	dispatchLinkedPerformer?(
		edit: AtomicDocumentEdit,
		anchor: number,
		options?: { onlyHere?: boolean }
	): void;
	/**
	 * The link a performer edit at `anchor` would be made inside: the other
	 * members and, with `edit`, the ones that edit would rewrite. `undefined`
	 * for a section no link holds.
	 */
	linkedPerformerScope?(
		anchor: number,
		edit?: AtomicDocumentEdit
	): LinkedPerformerReach | undefined;
	/**
	 * Apply an atomic edit without carrying it to linked peers, recording the
	 * addressed span as a deliberate difference in the same undo step.
	 */
	dispatchAtomicOnlyHere?(edit: AtomicDocumentEdit, range: TextRange): void;
	/**
	 * Where this edit would be written again if it were dispatched alone: the
	 * copies its section links carry it to, in the offsets the edit was planned
	 * in. None where the lyrics are not linked there, where a copy words the
	 * place its own way, or where the section is being edited on its own. A
	 * batch asks for each of its fixes, so the lines that change together can be
	 * ticked, previewed and written as one set.
	 */
	linkedCopies?(edit: AtomicDocumentEdit): TextEdit[];
	/** Render an atomic edit as a non-mutating editor decoration. */
	previewAtomic?(edit: AtomicDocumentEdit): void;
	/** Remove the current non-mutating edit preview. */
	clearPreview?(): void;
	undo(): void;
	redo(): void;
	revealRange(range: TextRange): void;
	setSelection(selection: SerializedSelection): void;
	/**
	 * Open the section-header picker for the section containing the cursor, as
	 * if the user pressed the insert-section shortcut. Optional so headless
	 * handles can omit it.
	 */
	requestSectionHeader?(): void;
	/** Open the existing performer picker for the retained lyric selection. */
	requestPerformerAssignment?(): void;
	/**
	 * Request Linking for the section containing the cursor or selection.
	 * Explicit editor and diagnostic actions share this target resolution.
	 */
	requestSectionLink?(): void;
	/**
	 * Show or hide find and replace, as if the user pressed `Mod-F`.
	 *
	 * The keystroke is bound to the *window* rather than to the editor, because
	 * the panel it opens is worth reaching from outside the document, so this is
	 * the second way in rather than the only one, and both run the find bar's
	 * own `openFind`. It focuses the find field itself, which is the one place
	 * in the workbench where a command moving focus is the whole point of it.
	 */
	toggleSearch?(): void;
	/** Open the guided performer-legend assignment for an inline mismatch. */
	requestPerformerLegendAssignment?(diagnostic: Diagnostic): void;
	/**
	 * How many steps the undo history holds. A receipt that offers to take one
	 * action back compares it, so its Undo never takes back a later step instead.
	 */
	getUndoDepth?(): number;
	/**
	 * Whether the whole of `range` is drawn inside the part of the lyrics on
	 * screen, or with `partly`, whether any of it is. A press that would change
	 * a line the reader cannot see shows the line first, and asks through this.
	 */
	isRangeVisible?(range: TextRange, options?: { partly?: boolean }): boolean;
	/**
	 * How many times the lyrics have moved up or down on screen, by their own
	 * scroller or by anything that holds it. Two equal readings mean they stood
	 * still in between: a press that showed a line compares them before the next
	 * one writes.
	 */
	getScrollCount?(): number;
	/** Every section link, for the shell to write down. */
	getSectionLinks?(): SectionLink[];
	/** Replace every section link, for a draft being opened. */
	setSectionLinks?(links: readonly SectionLink[]): void;
	/**
	 * Tie these sections together, keeping every word they already disagree on.
	 *
	 * Linking writes nothing on its own: the words the copies already share
	 * become the shared runs and the rest is set aside as each copy's own, which
	 * is what makes two choruses differing by a line linkable at all. Making a
	 * difference agree is asked for per difference, through `keepDifferent`.
	 *
	 * `headers` leads with the section the picker was opened from, which is the
	 * copy whose wording wins wherever one has to. Fewer than two takes the named
	 * one out of whatever group it was in.
	 *
	 * Header offsets rather than line numbers, because the caller resolved them
	 * against the parse it is holding.
	 */
	linkSections?(choice: SectionLinkChoice): void;
	/**
	 * Every difference in the group these headers would form, with each copy's
	 * own wording, what the picker's second list is built from.
	 */
	getLinkDifferences?(headerOffsets: readonly number[]): LinkDifference[];
	getLinkConnections?(headerOffsets: readonly number[]): LinkConnectionPreview[];
	/** Whether this linked section can enter section-only editing mode. */
	canTypeOnlyHere?(headerFrom: number): boolean;
	/** Whether this linked section is currently being edited independently. */
	isTypeOnlyHere?(headerFrom: number): boolean;
	/**
	 * Toggle section-only editing for this linked section.
	 *
	 * While enabled, every body edit stays in this copy and creates the smallest
	 * divergent run that can describe it. Turning it off preserves those runs and
	 * resumes mirroring edits made in shared text.
	 */
	typeOnlyHere?(headerFrom: number): boolean;
	/**
	 * A save point: the lyrics were copied or exported, so the marks on lines a
	 * linked edit changed in other sections clear.
	 */
	settleLinkedEdits?(): void;
	/** Every line anchor, for the shell to write down. */
	getLineAnchors?(): LineAnchor[];
	/** Every remembered `[?]` moment, for the shell to write down. */
	getUnclearMarks?(): UnclearMark[];
	/** Open the clues card over the `[?]` at this range. False where there is none to open. */
	openUnclearClues?(range: TextRange): boolean;
	/** Draw what an open clues card is about, or nothing. Never text and never an undo step. */
	markUnclearClues?(marks: UnclearClueMarks | undefined): void;
	/** Replace every remembered `[?]` moment, for a draft being opened. Never an undo step. */
	setUnclearMarks?(marks: readonly UnclearMark[]): void;
	/** A lyric line eligible for an explicit timing correction. */
	getTimingLine?(pos: number): { line: number; text: string } | undefined;
	/** Correct or clear one line using the same effects as the timestamp gutter. */
	setLineTiming?(line: number, time: number | undefined): boolean;
	/** Replace every line anchor, for a draft being opened. Never an undo step. */
	setLineAnchors?(anchors: readonly LineAnchor[]): void;
	/**
	 * Delete every line anchor as one step of the editor's history, so undo
	 * brings the whole column back. False when a composition is under way and
	 * nothing was deleted.
	 */
	deleteLineAnchors?(): boolean;
	/**
	 * Tell the editor where the audio is, or `undefined` when nothing is attached.
	 *
	 * This marks one cell of the timestamp column and does nothing else. It is not
	 * permitted to scroll, and there is no follow mode behind it: a document that
	 * moves under the hands of someone typing into it is the single fastest way
	 * to make a transcription tool unusable.
	 *
	 * `undefined` also takes the column away entirely, which is the honest
	 * reading: with no audio there is nothing to show a time for and nothing to
	 * anchor a line to.
	 *
	 * `playing` says whether the tape is running at that position. A pause that
	 * lasts lets the wash across the marked line's text rest, with the line
	 * number and timestamp keeping the color; omitted, it reads as running, so a
	 * shell that only ever pushes positions keeps the wash it always had.
	 */
	setMediaPlayhead?(time: number | undefined, playing?: boolean): void;
	/**
	 * Enter or leave sync mode, where the document stops taking typing and a tap
	 * anchors the caret's line before moving to the next one.
	 *
	 * The editor owns the mode; this only asks. What actually happened comes back
	 * through `onLyricSyncChange`, which also fires when the editor ends it by
	 * itself, on `Escape`, or on running out of lines.
	 */
	setLyricSync?(active: boolean): void;
	/**
	 * One tap of a run, for a pointer with no `Space` to press.
	 *
	 * The same command the key is bound to, not a synthesised key event, so the
	 * two paths cannot come to mean different things. A no-op outside a run, like
	 * the binding.
	 */
	tapLyricSync?(): void;
	/**
	 * Jump a run past lines that are already timed, landing on the last timed
	 * line before the next untimed one, with the tape rewound to that line's
	 * own anchor, so there is a whole line of run-up to tap against, exactly as
	 * a resumed run gives itself.
	 *
	 * A no-op outside a run and where there is nothing to skip: no untimed line
	 * remains ahead of the caret, or the next tap is already aimed at it.
	 */
	skipLyricSync?(): void;
	/**
	 * Answer the question a run stopped early leaves behind: `true` keeps the
	 * new times, `false` puts back the times the run started from, as one step
	 * undo can take back. False when nothing is asked.
	 */
	answerLyricSyncRetime?(keep: boolean): boolean;
	/**
	 * Refuse the linked fill whose notice is standing: go back to that
	 * section's first line and time the rest by hand. Inside a run it moves
	 * the run there; after a run the fill finished, it starts one over that
	 * section alone. False when no notice stands.
	 */
	timeLyricSyncByHand?(): boolean;
	/** Whether the document scrolls to keep the playing line at the reading line. */
	setFollowPlayhead?(follow: boolean): void;
}

/**
 * A lyric line tied to a moment in the audio it was transcribed from.
 *
 * Serialized against the line *number* rather than a character offset: offsets
 * shift on every keystroke earlier in the document, while a line keeps its
 * identity through anything typed inside it. Inside the editor the live truth is
 * a mapped range over the line's text; this is only how it is written down.
 */
export interface LineAnchor {
	/** 1-based, matching CodeMirror's own line numbering. */
	line: number;
	/** Seconds into the attached audio. */
	time: number;
}

/** What an open clues card draws in the lyrics. */
export interface UnclearClueMarks {
	gap: TextRange;
	/** The word the gap is taken to rhyme with. */
	rhyme?: TextRange;
	/** The word being tried in the gap. */
	trying?: string;
}

/**
 * A `[?]` and the moment in the audio it was written at.
 *
 * Not a line time, and never shown or exported as one. The marker is written
 * after the words went past, so this says roughly where to listen again.
 *
 * Written down as an offset into the draft's own text, like the selection: a
 * line can hold two gaps. A reader that finds no `[?]` there drops the moment.
 */
export interface UnclearMark {
	/** Offset of the marker's opening bracket. */
	from: number;
	/** Seconds into the attached audio. */
	time: number;
}

/** Immutable editor inputs owned by the application shell. */
export interface EditorContext {
	profile?: 'genius' | 'musixmatch';
	language: string;
	performers: readonly PerformerRecord[];
	ruleSetVersion: string;
}

/** Screen-coordinate request for an editor-owned source range. */
export interface EditorAnchorRequest {
	range: TextRange;
	prefer: 'above' | 'below';
	/**
	 * Words the user had selected when they asked, for a card that can offer
	 * something about them.
	 *
	 * Only the link card reads it, and only from the keyboard path: selecting
	 * lyrics and pressing the shortcut is how a difference is created by hand.
	 * The pointer path deliberately does not report one, because widening what a
	 * bare selection opens is how an uninvited card starts arriving on the most
	 * common gesture in a text editor.
	 */
	selection?: TextRange;
	/**
	 * The retained section a control on its own rule asked from, in a draft
	 * whose sections are tags outside the text and so have no header to resolve.
	 */
	sectionId?: string;
	/**
	 * The section whose own voice is asked for, when the request came from a
	 * bare caret. A caret names no passage, so the card asks who sings the
	 * section and writes its header. Only the performer picker reads it.
	 */
	sectionFrom?: number;
}

/** Events emitted by the editor without exposing CodeMirror state objects. */
export interface EditorCallbacks {
	onSnapshot(snapshot: EditorSnapshot): void;
	onAssignRequest(request: EditorAnchorRequest): void;
	onSectionHeaderRequest(request: EditorAnchorRequest): void;
	/** The exact rendered occurrence is supplied when a related range was aimed at. */
	onDiagnosticActivate(diagnostic: Diagnostic, range?: TextRange): void;
	onAnnouncement(message: string): void;
	/**
	 * A command declined to run and says why. Separate from `onAnnouncement`
	 * because a refusal is owed to the eye as well as the ear: nothing on screen
	 * changed, so a shell shows this one. Absent, it is announced.
	 */
	onRefusal?(message: string): void;
}
