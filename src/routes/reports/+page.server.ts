import { fail, redirect } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { jobContext } from '$lib/server/scheduler';
import { mailConfigured, MailError, sendMail } from '$lib/server/services/mail';
import { emailSettings, saveEmailSettings } from '$lib/server/services/jobs';
import { generateReport, listReports, reportableMonths } from '$lib/server/services/report';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	const ctx = jobContext();
	const [reports, months, email] = await Promise.all([
		listReports(db()),
		reportableMonths(db()),
		emailSettings(db())
	]);
	return {
		reports,
		months,
		email,
		mailReady: mailConfigured(ctx.mail),
		mailFrom: ctx.mail.from ?? null,
		aiModel: ctx.llm?.model ?? null
	};
};

export const actions: Actions = {
	generate: async ({ request }) => {
		const month = String((await request.formData()).get('month') ?? '');
		if (!/^\d{4}-\d{2}$/.test(month)) return fail(400, { error: 'Choose a month.' });
		await generateReport(db(), month);
		redirect(303, `/reports/${month}`);
	},
	email: async ({ request }) => {
		const f = await request.formData();
		await saveEmailSettings(db(), {
			to: String(f.get('to') ?? ''),
			reportEnabled: f.get('reportEnabled') === 'on',
			alertsEnabled: f.get('alertsEnabled') === 'on',
			summaryLanguage: f.get('summaryLanguage') === 'nl' ? 'nl' : 'en'
		});
		return { emailSaved: true };
	},
	test: async () => {
		const s = await emailSettings(db());
		try {
			await sendMail(jobContext().mail, s.to, {
				subject: 'Fynancer · test email',
				html: '<p>Email from Fynancer works.</p>',
				text: 'Email from Fynancer works.'
			});
		} catch (e) {
			if (e instanceof MailError) return fail(400, { mailError: e.message });
			throw e;
		}
		return { testSent: s.to };
	}
};
