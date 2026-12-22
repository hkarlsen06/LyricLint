/** The word list is English, so the clues are offered for English lyrics only. */
export function cluesAvailable(language: string | undefined): boolean {
	return language?.toLowerCase().split('-')[0] === 'en';
}
