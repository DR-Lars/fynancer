import type { Email } from './reportEmail';

export interface MailConfig {
	postalUrl?: string;
	apiKey?: string;
	from?: string;
}

export class MailError extends Error {}

export const mailConfigured = (c: MailConfig) => !!(c.postalUrl && c.apiKey && c.from);

/**
 * Sends an email through Postal's HTTP API (POST /api/v1/send/message with the server API
 * key in X-Server-API-Key). Throws MailError with Postal's message when it is refused.
 */
export async function sendMail(
	c: MailConfig,
	to: string,
	email: Email,
	fetchImpl: typeof fetch = fetch
): Promise<void> {
	if (!mailConfigured(c))
		throw new MailError('Email is not set up (POSTAL_URL, POSTAL_API_KEY, MAIL_FROM).');
	const recipients = to
		.split(/[,;\s]+/)
		.map((s) => s.trim())
		.filter(Boolean);
	if (!recipients.length || recipients.some((r) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r)))
		throw new MailError('Enter a valid email address.');
	let res: Response;
	try {
		res = await fetchImpl(`${c.postalUrl!.replace(/\/$/, '')}/api/v1/send/message`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-server-api-key': c.apiKey! },
			body: JSON.stringify({
				to: recipients,
				from: c.from,
				subject: email.subject,
				html_body: email.html,
				plain_body: email.text,
				tag: 'fynancer'
			}),
			signal: AbortSignal.timeout(20_000)
		});
	} catch (e) {
		throw new MailError(`Postal can't be reached: ${(e as Error).message}`);
	}
	let body: { status?: string; data?: { message?: string; code?: string } } = {};
	try {
		body = await res.json();
	} catch {
		// not JSON: handled below
	}
	if (!res.ok || body.status !== 'success') {
		throw new MailError(
			`Postal refused the email (${res.status}${body.data?.code ? `, ${body.data.code}` : ''}${body.data?.message ? `: ${body.data.message}` : ''}).`
		);
	}
}
