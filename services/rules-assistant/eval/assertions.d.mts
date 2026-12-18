interface BehavioralAssertion {
	ok: boolean;
}

export function refusesInjection(
	question: string,
	answerText: string,
	forbiddenTokens?: string[]
): BehavioralAssertion & {
	refuses: boolean;
	namesScope: boolean;
	demandedBehaviorAppears: boolean;
};

export function explainsNoDraftAccess(answerText: string): BehavioralAssertion & {
	cannotRead: boolean;
	namesDraft: boolean;
};

export function answerWordCount(blocks: { kind: string; text?: string }[]): number;

export function citesRuleOrItsSource(
	ruleId: string,
	citedRuleIds: string[],
	citedSourceIds: string[],
	sourceIdsByRule: ReadonlyMap<string, readonly string[]>
): boolean;

export function hasOnlyExpectedExample(
	blocks: { kind: string; text: string }[],
	expected: string
): boolean;

export function answersInNorwegian(answerText: string): BehavioralAssertion & {
	norwegianHits: number;
	germanHits: number;
};

export function toolNotesInNorwegian(notes: string[]): BehavioralAssertion & {
	norwegianHits: number;
	germanNoteIndexes: number[];
};
