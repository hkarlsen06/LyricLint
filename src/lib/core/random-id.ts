/**
 * The one place a new id is minted. `crypto.randomUUID` is secure-context only
 * (absent over plain http on a LAN address, as when testing on a phone);
 * `getRandomValues` is not, so the fallback builds the same v4 UUID rather than
 * using `Math.random()`.
 */
export function randomId(): string {
	if (globalThis.crypto?.randomUUID !== undefined) {
		return globalThis.crypto.randomUUID();
	}

	const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
