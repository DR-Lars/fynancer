import { error, fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { jobContext } from '$lib/server/scheduler';
import { emailReport, emailSettings } from '$lib/server/services/jobs';
import { mailConfigured, MailError } from '$lib/server/services/mail';
import { generateReport, getReport } from '$lib/server/services/report';
import { llmConfig } from '$lib/server/ai/config';
import { writeReportSummary } from '$lib/server/ai/reportSummary';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
	if (!/^\d{4}-\d{2}$/.test(params.month)) error(404, 'Not a month');
	const r = await getReport(db(), params.month);
	if (!r) error(404, 'No report for this month yet. Make it on the reports page.');
	const email = await emailSettings(db());
	return {
		report: r,
		canEmail: mailConfigured(jobContext().mail) && !!email.to,
		to: email.to,
		aiModel: llmConfig().model ?? null
	};
};

export const actions: Actions = {
	regenerate: async ({ params }) => {
		await generateReport(db(), params.month);
	},
	summary: async ({ params }) => {
		const s = await emailSettings(db());
		try {
			await writeReportSummary(db(), llmConfig(), params.month, s.summaryLanguage);
		} catch (e) {
			return fail(502, { aiError: (e as Error).message });
		}
	},
	send: async ({ params }) => {
		const s = await emailSettings(db());
		try {
			await emailReport(db(), params.month, s.to, jobContext());
		} catch (e) {
			if (e instanceof MailError) return fail(400, { mailError: e.message });
			throw e;
		}
		return { sent: s.to };
	}
};
