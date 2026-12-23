/**
 * Pure rendering of the monthly report and the alert digest as email (HTML + plain text).
 * Inline styles only: mail clients ignore style sheets.
 */
import { formatCents, formatDate } from '../../format';
import type { MonthlyReport } from './report';

export interface Email {
	subject: string;
	html: string;
	text: string;
}

export function escapeHtml(s: string): string {
	return s
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

export const monthLabel = (ym: string) =>
	new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-GB', {
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC'
	});

const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)} %`);
const change = (now: number, before: number) => {
	const d = now - before;
	return d === 0 ? '±0' : `${d > 0 ? '+' : '−'}${formatCents(Math.abs(d))}`;
};

/** A small section: title + rows of [label, value] (values are already safe strings). */
function section(
	title: string,
	rows: [string, string][],
	note?: string
): { html: string; text: string } {
	if (!rows.length && !note) return { html: '', text: '' };
	const html =
		`<h2 style="font-size:15px;margin:24px 0 8px;color:#0f172a">${escapeHtml(title)}</h2>` +
		(rows.length
			? `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows
					.map(
						([l, v]) =>
							`<tr><td style="padding:4px 0;border-bottom:1px solid #f1f5f9;color:#334155">${escapeHtml(l)}</td><td style="padding:4px 0;border-bottom:1px solid #f1f5f9;text-align:right;white-space:nowrap;color:#0f172a">${escapeHtml(v)}</td></tr>`
					)
					.join('')}</table>`
			: '') +
		(note ? `<p style="font-size:13px;color:#64748b;margin:6px 0 0">${escapeHtml(note)}</p>` : '');
	const text =
		`\n${title}\n${'-'.repeat(title.length)}\n` +
		rows.map(([l, v]) => `${l}: ${v}`).join('\n') +
		(note ? `\n${note}` : '') +
		'\n';
	return { html, text };
}

function wrap(title: string, intro: string, body: string, link: string | null): string {
	return `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:600px;margin:0 auto;padding:24px;background:#ffffff">
<h1 style="font-size:20px;margin:0 0 4px;color:#0f172a">${escapeHtml(title)}</h1>
<p style="font-size:13px;color:#64748b;margin:0 0 8px">${escapeHtml(intro)}</p>
${body}
${link ? `<p style="margin:24px 0 0"><a href="${escapeHtml(link)}" style="color:#0f172a">Open in Fynancer</a></p>` : ''}
</div></body></html>`;
}

/** The monthly report as an email. `appUrl` (e.g. https://fynancer.example) adds a link. */
export function renderReportEmail(
	r: MonthlyReport,
	appUrl?: string | null,
	summary?: string | null
): Email {
	const title = `Fynancer · ${monthLabel(r.month)}`;
	const intro = r.complete
		? `Data up to ${formatDate(r.dataUntil!)}.`
		: `Incomplete: imported data only goes up to ${r.dataUntil ? formatDate(r.dataUntil) : 'nothing yet'}.`;
	const parts: { html: string; text: string }[] = [];

	if (summary?.trim()) {
		const paras = summary
			.trim()
			.split(/\n\s*\n/)
			.map((p) => p.replace(/\*\*|__/g, '').trim())
			.filter(Boolean);
		parts.push({
			html: `<div style="font-size:14px;line-height:1.5;color:#0f172a;background:#f8fafc;border-radius:8px;padding:12px 14px;margin:0 0 16px">${paras.map((p) => `<p style="margin:0 0 8px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('')}</div>`,
			text: `\n${paras.join('\n\n')}\n`
		});
	}

	parts.push(
		section('Overview', [
			['Income', formatCents(r.totals.incomeCents)],
			['Spending', formatCents(-r.totals.expenseCents)],
			['Net', formatCents(r.totals.netCents)],
			['Savings rate', pct(r.totals.savingsRate)],
			['Spending vs previous month', change(-r.totals.expenseCents, -r.previous.expenseCents)],
			['Spending vs 3-month average', change(-r.totals.expenseCents, -r.averageExpenseCents)]
		])
	);

	const moved = [...r.categories]
		.map((c) => ({ ...c, d: c.cents - c.previousCents }))
		.filter((c) => Math.abs(c.d) >= 1000)
		.sort((a, b) => Math.abs(b.d) - Math.abs(a.d))
		.slice(0, 5);
	parts.push(
		section(
			'Spending per category',
			r.categories.slice(0, 8).map((c) => [c.name, formatCents(c.cents)]),
			moved.length
				? `Biggest changes: ${moved.map((c) => `${c.name} ${change(c.cents, c.previousCents)}`).join(', ')}.`
				: undefined
		)
	);

	parts.push(
		section(
			'Budgets',
			r.budgets.map((b) => [
				b.name,
				`${formatCents(b.spentCents)} of ${formatCents(b.budgetCents)}${b.spentCents > b.budgetCents ? ' · over' : ''}`
			])
		)
	);

	parts.push(
		section(
			'Put aside',
			r.savings.map((s) => [
				s.name,
				`${formatCents(s.putAsideCents)}${s.targetCents ? ` / target ${formatCents(s.targetCents)}${s.putAsideCents >= s.targetCents ? ' ✓' : ''}` : ''}${s.spentCents < 0 ? ` · ${formatCents(-s.spentCents)} paid directly` : ''}`
			])
		)
	);

	parts.push(
		section(
			'Pension savings',
			r.pension.map((p) => [
				`${p.name} ${p.year}`,
				`${formatCents(p.paidCents)}${p.capCents ? ` of ${formatCents(p.capCents)}` : ''}${p.reductionCents !== null ? ` · reduction ${formatCents(p.reductionCents)}` : ''}`
			])
		)
	);

	const nw = r.netWorth;
	const nwRows: [string, string][] = [];
	if (nw.endCents !== null)
		nwRows.push([
			'Net worth',
			`${formatCents(nw.endCents)}${nw.previousEndCents !== null ? ` (${change(nw.endCents, nw.previousEndCents)})` : ''}`
		]);
	if (nw.portfolioEndCents !== null)
		nwRows.push([
			'Portfolio',
			`${formatCents(nw.portfolioEndCents)}${nw.portfolioPreviousEndCents !== null ? ` (${change(nw.portfolioEndCents, nw.portfolioPreviousEndCents)})` : ''}`
		]);
	parts.push(
		section(
			'Net worth at the end of the month',
			nwRows,
			nw.estimated ? 'Partly estimated.' : undefined
		)
	);

	const rec: [string, string][] = [
		...r.recurring.new.map((x): [string, string] => [
			`New: ${x.label}`,
			`${formatCents(x.amountCents)} ${x.interval}`
		]),
		...r.recurring.priceChanges.map((x): [string, string] => [
			`Price changed: ${x.label}`,
			`${formatCents(x.fromCents)} → ${formatCents(x.toCents)}`
		]),
		...r.recurring.stopped.map((x): [string, string] => [
			`Stopped: ${x.label}`,
			`${formatCents(x.amountCents)} ${x.interval}`
		])
	];
	parts.push(section('Subscriptions and recurring payments', rec));

	parts.push(
		section(
			'Shared costs',
			r.shared.map((s) => [
				s.name,
				s.balanceCents > 0
					? `owes you ${formatCents(s.balanceCents)}`
					: `you owe ${formatCents(-s.balanceCents)}`
			])
		)
	);

	const todo: [string, string][] = [];
	if (r.alerts.total)
		todo.push([
			'Alerts this month',
			`${r.alerts.total}${r.alerts.critical ? ` · ${r.alerts.critical} critical` : ''}${r.alerts.warning ? ` · ${r.alerts.warning} warning` : ''}`
		]);
	if (r.documentsWaiting)
		todo.push(['Documents waiting for a transaction', String(r.documentsWaiting)]);
	parts.push(
		section(
			'To look at',
			todo,
			r.alerts.top.length ? r.alerts.top.map((a) => `• ${a.title}`).join(' ') : undefined
		)
	);

	const link = appUrl ? `${appUrl.replace(/\/$/, '')}/reports/${r.month}` : null;
	return {
		subject: title,
		html: wrap(title, intro, parts.map((p) => p.html).join('\n'), link),
		text: `${title}\n${intro}\n${parts.map((p) => p.text).join('')}${link ? `\n${link}\n` : ''}`
	};
}

export interface AlertForEmail {
	title: string;
	detail: string | null;
	severity: string;
	date: string;
	href: string | null;
}

/** New critical / warning alerts in one email. */
export function renderAlertsEmail(alerts: AlertForEmail[], appUrl?: string | null): Email {
	const base = appUrl?.replace(/\/$/, '') ?? null;
	const n = alerts.length;
	const subject = `Fynancer · ${n} new ${n === 1 ? 'alert' : 'alerts'}`;
	const items = alerts.map((a) => {
		const href = base && a.href ? `${base}${a.href}` : null;
		const mark = a.severity === 'critical' ? '⛔' : '⚠';
		return {
			html: `<li style="margin:0 0 10px"><strong>${mark} ${href ? `<a href="${escapeHtml(href)}" style="color:#0f172a">${escapeHtml(a.title)}</a>` : escapeHtml(a.title)}</strong><br><span style="font-size:13px;color:#64748b">${escapeHtml(formatDate(a.date))}${a.detail ? ` · ${escapeHtml(a.detail)}` : ''}</span></li>`,
			text: `${mark} ${a.title} (${formatDate(a.date)})${a.detail ? `\n   ${a.detail}` : ''}${href ? `\n   ${href}` : ''}`
		};
	});
	return {
		subject,
		html: wrap(
			subject,
			'New since the last import or change.',
			`<ul style="padding-left:18px;font-size:14px;color:#0f172a">${items.map((i) => i.html).join('')}</ul>`,
			base ? `${base}/alerts` : null
		),
		text: `${subject}\n\n${items.map((i) => i.text).join('\n')}\n${base ? `\n${base}/alerts\n` : ''}`
	};
}
