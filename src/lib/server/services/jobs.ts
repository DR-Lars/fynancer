import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { alerts, transactions } from '../db/schema';
import {
	addMonths,
	generateReport,
	getReport,
	markReportEmailed,
	monthEnd,
	monthStart
} from './report';
import { renderAlertsEmail, renderReportEmail } from './reportEmail';
import { MailError, mailConfigured, sendMail, type MailConfig } from './mail';
import { getSettings, saveSettings } from './settings';
import { syncDue } from './bankSync';
import { refreshDerived } from './categorize';
import { refreshAlerts } from './alerts';
import type { EnableBankingClient } from './enableBanking';
import type { LlmConfig } from '../ai/llm';
import { embedTransactions } from '../ai/embeddings';
import { suggestWithLlm } from '../ai/categorize';
import { writeReportSummary, type SummaryLanguage } from '../ai/reportSummary';

export interface EmailSettings {
	/** Recipient(s), comma separated. */
	to: string;
	/** Email the monthly report when it is made. */
	reportEnabled: boolean;
	/** Email new critical / warning alerts. */
	alertsEnabled: boolean;
	/** Only alerts first seen after this moment (when alert emails were switched on). */
	alertsSince: string;
	/** Language of the AI summary on the monthly report (5.5). */
	summaryLanguage: SummaryLanguage;
}

export const DEFAULT_EMAIL_SETTINGS: EmailSettings = {
	to: '',
	reportEnabled: false,
	alertsEnabled: false,
	alertsSince: '',
	summaryLanguage: 'en'
};

export const emailSettings = (db: Db) => getSettings(db, 'email', DEFAULT_EMAIL_SETTINGS);

export async function saveEmailSettings(
	db: Db,
	s: Omit<EmailSettings, 'alertsSince' | 'summaryLanguage'> & { summaryLanguage?: SummaryLanguage }
) {
	const old = await emailSettings(db);
	await saveSettings(db, 'email', {
		...s,
		summaryLanguage: s.summaryLanguage ?? old.summaryLanguage,
		to: s.to.trim(),
		// Switching alert emails on starts from now: no flood of older alerts.
		alertsSince:
			s.alertsEnabled && (!old.alertsEnabled || !old.alertsSince)
				? new Date().toISOString()
				: old.alertsSince
	});
}

export interface JobContext {
	mail: MailConfig;
	appUrl?: string | null;
	fetchImpl?: typeof fetch;
	/** Set when Enable Banking is configured: bank sync runs first. */
	bankClient?: EnableBankingClient | null;
	/** Set when a local model is configured: embeddings and AI suggestions (5.4). */
	llm?: LlmConfig | null;
}

/** Emails the report of a month (made first if needed). Records the result on the report. */
export async function emailReport(db: Db, month: string, to: string, ctx: JobContext) {
	const r = (await getReport(db, month)) ?? { content: await generateReport(db, month) };
	try {
		const summary = 'aiSummary' in r ? r.aiSummary : null;
		await sendMail(ctx.mail, to, renderReportEmail(r.content, ctx.appUrl, summary), ctx.fetchImpl);
		await markReportEmailed(db, month, { to });
	} catch (e) {
		if (e instanceof MailError) await markReportEmailed(db, month, { error: e.message });
		throw e;
	}
}

/** The month the automatic report is for: the calendar month before `now`. */
export const reportMonthFor = (now: Date) => addMonths(now.toISOString().slice(0, 7), -1);

/**
 * One run of the hourly job:
 * 0. Bank sync (phase 4): each active connection once a day; then the derived data is
 *    refreshed, which also updates the consent reminders.
 * 0b. Local AI (5.4): embeddings for new transactions (then a refresh, so the learning uses
 *    them) and AI category suggestions for what nothing else could place.
 * 1. Monthly report for last month, once: as soon as the imported data reaches the end of
 *    that month, or from the 15th anyway (exports may never cover the last days). Emailed
 *    when switched on.
 * 2. New critical / warning alerts in one email, when switched on.
 * Email problems are recorded, never thrown: the job keeps running.
 */
export async function runJobs(db: Db, now: Date, ctx: JobContext) {
	const out: {
		report?: string;
		reportEmailError?: string;
		alertsEmailed?: number;
		alertsError?: string;
		synced?: number;
		syncedRows?: number;
		syncErrors?: string[];
		reportSummary?: boolean;
		embedded?: number;
		aiSuggested?: number;
		aiError?: string;
	} = {};

	let refresh = false;
	if (ctx.bankClient) {
		const r = await syncDue(db, ctx.bankClient, now);
		out.synced = r.synced;
		out.syncedRows = r.inserted;
		if (r.errors.length) out.syncErrors = r.errors;
		if (r.inserted > 0) refresh = true;
		else await refreshAlerts(db);
	}
	if (ctx.llm?.baseUrl) {
		try {
			if (ctx.llm.embedModel) {
				out.embedded = await embedTransactions(db, ctx.llm, { fetchImpl: ctx.fetchImpl });
				if (out.embedded > 0) refresh = true;
			}
			if (refresh) {
				await refreshDerived(db);
				refresh = false;
			}
			if (ctx.llm.model)
				out.aiSuggested = await suggestWithLlm(db, ctx.llm, { fetchImpl: ctx.fetchImpl });
		} catch (e) {
			out.aiError = (e as Error).message;
		}
	}
	if (refresh) await refreshDerived(db);

	const settings = await emailSettings(db);
	const canMail = mailConfigured(ctx.mail) && !!settings.to;

	const month = reportMonthFor(now);
	const existing = await getReport(db, month);
	if (!existing) {
		const [r] = await db
			.select({
				inMonth:
					sql<number>`count(*) filter (where ${transactions.bookingDate} between ${monthStart(month)} and ${monthEnd(month)})`.mapWith(
						Number
					),
				until: sql<string | null>`max(${transactions.bookingDate})::text`
			})
			.from(transactions);
		const covered = !!r?.until && r.until >= monthEnd(month);
		if (r && r.inMonth > 0 && (covered || now.getUTCDate() >= 15)) {
			await generateReport(db, month, true);
			out.report = month;
			// 5.5: a written summary first, so it goes out with the email.
			if (ctx.llm?.model) {
				try {
					await writeReportSummary(db, ctx.llm, month, settings.summaryLanguage, ctx.fetchImpl);
					out.reportSummary = true;
				} catch (e) {
					out.aiError = (e as Error).message;
				}
			}
			if (settings.reportEnabled && canMail) {
				try {
					await emailReport(db, month, settings.to, ctx);
				} catch (e) {
					out.reportEmailError = (e as Error).message;
				}
			}
		}
	}

	if (settings.alertsEnabled && canMail) {
		const fresh = await db
			.select({
				id: alerts.id,
				title: alerts.title,
				detail: alerts.detail,
				severity: alerts.severity,
				date: alerts.date,
				href: alerts.href
			})
			.from(alerts)
			.where(
				and(
					eq(alerts.status, 'new'),
					inArray(alerts.severity, ['critical', 'warning']),
					isNull(alerts.emailedAt),
					settings.alertsSince ? gte(alerts.firstSeenAt, new Date(settings.alertsSince)) : undefined
				)
			)
			.orderBy(alerts.date);
		if (fresh.length) {
			try {
				await sendMail(ctx.mail, settings.to, renderAlertsEmail(fresh, ctx.appUrl), ctx.fetchImpl);
				await db
					.update(alerts)
					.set({ emailedAt: now })
					.where(
						inArray(
							alerts.id,
							fresh.map((a) => a.id)
						)
					);
				out.alertsEmailed = fresh.length;
			} catch (e) {
				out.alertsError = (e as Error).message;
			}
		}
	}
	return out;
}

/** Runs the job unless another instance (another replica) holds the lock right now. */
export async function runJobsLocked(db: Db, now: Date, ctx: JobContext) {
	return db.transaction(async (tx) => {
		const [l] = await tx.execute<{ ok: boolean }>(
			sql`select pg_try_advisory_xact_lock(hashtext('fynancer-jobs')) as ok`
		);
		if (!l?.ok) return null;
		return runJobs(db, now, ctx);
	});
}
