import {
	importDocument,
	planProfileSwitch,
	renderProfile,
	resolveDecision,
	type ConversionDocument,
	type EngineResult
} from './index.js';
import type { ConversionAction } from './decisions.js';
import type { ProfileId } from '../profiles/types.js';
import type { SectionType } from './section-types.js';
import { createConversionEnvelope } from '../persistence/conversion.js';
import { profilePolicyVersions } from '../profiles/versions.js';

export function value<T>(result: EngineResult<T>): T {
	if (!result.ok) throw new Error(result.refusal.message);
	return result.value;
}
export function musixmatch(text: string): ConversionDocument {
	return value(importDocument({ text, profile: 'musixmatch', language: 'en' }));
}
export function plain(document: ConversionDocument) {
	return value(renderProfile(document, 'musixmatch'));
}
/** Tags the `nth` stanza that opens with `line`, as the Song outline does. */
export function tag(
	document: ConversionDocument,
	line: string,
	nth = 0,
	type: SectionType = 'Chorus'
): ConversionDocument {
	const projection = plain(document);
	let at = -1;
	for (let index = 0; index <= nth; index++) at = projection.text.indexOf(line, at + 1);
	return value(resolveDecision(document, projection, { kind: 'insertSection', at, type })).document;
}

/** Builds a saved active projection through the public conversion APIs. */
export function conversionFixture(
	text: string,
	profile: ProfileId = 'musixmatch',
	actions: { profile: ProfileId; action: ConversionAction }[] = []
) {
	const imported = importDocument({ text, profile: 'genius', language: 'en' });
	if (!imported.ok) throw new Error(imported.refusal.message);
	let model = imported.value;
	for (const step of actions) {
		const projection = renderProfile(model, step.profile);
		if (!projection.ok) throw new Error(projection.refusal.message);
		const result = resolveDecision(model, projection.value, step.action);
		if (!result.ok) throw new Error(result.refusal.message);
		model = result.value.document;
	}
	const plan = planProfileSwitch(model, { from: 'genius', to: profile });
	if (!plan.ok) throw new Error(plan.refusal.message);
	return createConversionEnvelope(plan.value.document, profile, profilePolicyVersions);
}
