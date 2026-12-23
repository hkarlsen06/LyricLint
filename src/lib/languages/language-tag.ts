/** The bounded language-tag syntax accepted by editing commands, including custom codes. */
export function isLanguageTag(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		value.length <= 128 &&
		/^[A-Za-z]{2,8}(?:[-_][A-Za-z0-9]{1,8})*$/u.test(value)
	);
}

/** Whether a BCP-47-like tag names English, including regional variants. */
export function isEnglishLanguage(tag: string): boolean {
	return /^en(?:-|$)/iu.test(tag.trim().replaceAll('_', '-'));
}
