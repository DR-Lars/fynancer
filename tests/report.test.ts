import { describe, expect, it } from 'vitest';
import {
	escapeHtml,
	renderAlertsEmail,
	renderReportEmail
} from '../src/lib/server/services/reportEmail';
import { MailError, sendMail } from '../src/lib/server/services/mail';
import { reportMonthFor } from '../src/lib/server/services/jobs';
import type { MonthlyReport } from '../src/lib/server/services/report';

const report: MonthlyReport = {
	month: '2026-11',
	generatedAt: '2026-12-01T08:00:00Z',
	dataUntil: '2026-12-02',
	complete: true,
	totals: { incomeCents: 300000, expenseCents: -180000, netCents: 120000, savingsRate: 0.4 },
	previous: { incomeCents: 300000, expenseCents: -150000 },
	averageExpenseCents: -160000,
	categories: [
		{ name: 'Food <script>', cents: 60000, previousCents: 40000 },
		{ name: 'Housing', cents: 90000, previousCents: 90000 }
	],
	budgets: [{ name: 'Food', budgetCents: 50000, spentCents: 60000 }],
	savings: [
		{ name: 'KBC', role: 'short_term', putAsideCents: 50000, targetCents: 50000, spentCents: 0 }
	],
	pension: [
		{
			name: 'Pensioensparen',
			year: 2026,
			paidCents: 96250,
			capCents: 105000,
			reductionCents: 28875
		}
	],
	netWorth: {
		endCents: 2500000,
		previousEndCents: 2400000,
		portfolioEndCents: 1000000,
		portfolioPreviousEndCents: 950000,
		estimated: false
	},
	recurring: {
		new: [{ label: 'Netflix', amountCents: -1399, interval: 'monthly' }],
		priceChanges: [],
		stopped: []
	},
	shared: [{ name: 'Tom', balanceCents: 2500 }],
	documentsWaiting: 2,
	alerts: {
		total: 1,
		critical: 1,
		warning: 0,
		top: [{ title: 'Refused', severity: 'critical', date: '2026-11-03' }]
	}
};

describe('report email', () => {
	it('shows the figures and escapes text from the data', () => {
		const e = renderReportEmail(report, 'https://fyn.example/');
		expect(e.subject).toBe('Fynancer · November 2026');
		expect(e.html).toContain('Food &lt;script&gt;');
		expect(e.html).not.toContain('<script>');
		expect(e.html).toContain('https://fyn.example/reports/2026-11');
		expect(e.text).toContain('Savings rate: 40 %');
		expect(e.text).toContain('· over');
		expect(e.text).toContain('Tom: owes you');
		expect(e.text).toContain('Food <script> +€');
	});
	it('puts the AI summary first, escaped', () => {
		const e = renderReportEmail(report, null, 'You spent **less**.\n\n<b>Watch</b> KBC.');
		expect(e.html.indexOf('You spent less.')).toBeLessThan(e.html.indexOf('Overview'));
		expect(e.html).toContain('&lt;b&gt;Watch&lt;/b&gt;');
		expect(e.text).toContain('You spent less.\n\n<b>Watch</b> KBC.');
	});

	it('says when the data is incomplete', () => {
		const e = renderReportEmail({ ...report, complete: false, dataUntil: '2026-11-20' });
		expect(e.text).toContain('Incomplete');
	});
	it('lists new alerts with links', () => {
		const e = renderAlertsEmail(
			[
				{
					title: 'A & B',
					detail: null,
					severity: 'warning',
					date: '2026-11-03',
					href: '/transactions/5'
				}
			],
			'https://fyn.example'
		);
		expect(e.subject).toBe('Fynancer · 1 new alert');
		expect(e.html).toContain('A &amp; B');
		expect(e.html).toContain('https://fyn.example/transactions/5');
	});
	it('escapes all special characters', () => {
		expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
			'&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;'
		);
	});
});

describe('sendMail via Postal', () => {
	const cfg = { postalUrl: 'https://postal.example/', apiKey: 'key123', from: 'fyn@example.com' };
	const email = { subject: 'S', html: '<p>h</p>', text: 't' };
	const fake = (status: number, body: unknown) => {
		const calls: { url: string; init: RequestInit }[] = [];
		const f = (async (url: string, init: RequestInit) => {
			calls.push({ url, init });
			return new Response(JSON.stringify(body), { status });
		}) as unknown as typeof fetch;
		return { f, calls };
	};

	it('posts to /api/v1/send/message with the server key', async () => {
		const { f, calls } = fake(200, { status: 'success', data: { message_id: 'x' } });
		await sendMail(cfg, 'a@b.be, c@d.be', email, f);
		expect(calls[0].url).toBe('https://postal.example/api/v1/send/message');
		expect((calls[0].init.headers as Record<string, string>)['x-server-api-key']).toBe('key123');
		const body = JSON.parse(String(calls[0].init.body));
		expect(body).toMatchObject({
			to: ['a@b.be', 'c@d.be'],
			from: 'fyn@example.com',
			subject: 'S',
			html_body: '<p>h</p>',
			plain_body: 't'
		});
	});
	it('reports what Postal refused', async () => {
		const { f } = fake(200, {
			status: 'error',
			data: { code: 'UnauthenticatedFromAddress', message: 'not allowed' }
		});
		await expect(sendMail(cfg, 'a@b.be', email, f)).rejects.toThrow(
			/UnauthenticatedFromAddress: not allowed/
		);
	});
	it('refuses bad addresses and missing setup before calling', async () => {
		const { f, calls } = fake(200, { status: 'success' });
		await expect(sendMail(cfg, 'not-an-address', email, f)).rejects.toBeInstanceOf(MailError);
		await expect(sendMail({}, 'a@b.be', email, f)).rejects.toThrow(/not set up/);
		expect(calls).toHaveLength(0);
	});
});

describe('reportMonthFor', () => {
	it('is the calendar month before', () => {
		expect(reportMonthFor(new Date('2027-01-01T06:00:00Z'))).toBe('2026-12');
		expect(reportMonthFor(new Date('2026-03-31T23:00:00Z'))).toBe('2026-02');
	});
});
