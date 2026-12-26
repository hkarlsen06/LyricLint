/** Something to press that is unmistakably not part of the overlay under test. */
export function outside(): HTMLButtonElement {
	const button = document.createElement('button');
	button.type = 'button';
	button.textContent = 'Elsewhere';
	button.dataset.outside = '';
	// Pinned to a corner so the overlay cannot sit under the pointer instead.
	button.style.cssText = 'position: fixed; right: 0; bottom: 0; z-index: 100;';
	document.body.append(button);
	return button;
}

export function removeOutside(): void {
	for (const node of document.querySelectorAll('[data-outside]')) {
		node.remove();
	}
}
