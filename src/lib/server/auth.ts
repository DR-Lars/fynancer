import { createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'fynancer_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

function sign(payload: string, secret: string): string {
	return createHmac('sha256', secret).update(payload).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
	const ab = Buffer.from(a);
	const bb = Buffer.from(b);
	return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Session token: "<expiry unix seconds>.<hmac>". Stateless, single user. */
export function createSessionToken(secret: string, now = Date.now()): string {
	const expires = Math.floor(now / 1000) + SESSION_MAX_AGE_SECONDS;
	const payload = String(expires);
	return `${payload}.${sign(payload, secret)}`;
}

export function verifySessionToken(
	token: string | undefined,
	secret: string,
	now = Date.now()
): boolean {
	if (!token) return false;
	const [payload, signature] = token.split('.');
	if (!payload || !signature) return false;
	if (!safeEqual(signature, sign(payload, secret))) return false;
	const expires = Number(payload);
	return Number.isFinite(expires) && expires * 1000 > now;
}

export function checkPassword(given: string, expected: string): boolean {
	// Compare HMACs so the comparison is constant-time regardless of length.
	const key = 'fynancer-password-check';
	return safeEqual(sign(given, key), sign(expected, key));
}
