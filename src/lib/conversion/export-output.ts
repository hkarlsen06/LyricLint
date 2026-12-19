import type { ConversionEnvelope } from '../persistence/conversion.js';
import { otherProfile } from '../persistence/writing.js';
import type { ProfileId } from '../profiles/types.js';
import { importDocument } from './import.js';
import type { EngineResult } from './model.js';
import { planProfileSwitch } from './plan.js';

/**
 * The other format's output for a main draft as it stands. Pure: nothing is
 * stored and primary storage is not upgraded. The export dialog shows this
 * when nothing was edited, and an edited export keeps the one it was made
 * from as the base its later updates are measured against.
 */
export function generateExport(source: {
	text: string;
	conversion?: ConversionEnvelope | undefined;
	profile: ProfileId;
	language: string;
}): EngineResult<string> {
	const model = source.conversion
		? { ok: true as const, value: source.conversion.model }
		: importDocument({ text: source.text, profile: source.profile, language: source.language });
	if (!model.ok) return model;
	const plan = planProfileSwitch(model.value, {
		from: source.profile,
		to: otherProfile(source.profile)
	});
	if (!plan.ok) return plan;
	return { ok: true, value: plan.value.projection.text };
}
