import { config } from './config';
import { db } from './db/client';
import { runJobsLocked, type JobContext } from './services/jobs';
import { bankClient } from './bankSyncClient';
import { llmConfig } from './ai/config';

const HOUR = 60 * 60 * 1000;
// Survives hot reloads in development: one timer per process.
const g = globalThis as { __fynancerScheduler?: boolean };

export function jobContext(): JobContext {
	const c = config();
	let client = null;
	try {
		client = bankClient();
	} catch (e) {
		console.warn(`[fynancer] bank sync: ${(e as Error).message}`);
	}
	return {
		bankClient: client,
		llm: llmConfig(),
		mail: { postalUrl: c.POSTAL_URL, apiKey: c.POSTAL_API_KEY, from: c.MAIL_FROM },
		appUrl: c.ORIGIN ?? null
	};
}

/**
 * The hourly job in the app process (bank sync, local AI, monthly report, alert emails). A database lock makes
 * sure only one instance runs it at a time, so several replicas are fine.
 */
export function startScheduler() {
	if (g.__fynancerScheduler || config().SCHEDULER === 'false') return;
	g.__fynancerScheduler = true;
	const tick = async () => {
		try {
			const r = await runJobsLocked(db(), new Date(), jobContext());
			if (r?.report) console.info(`[fynancer] monthly report made for ${r.report}`);
			if (r?.synced) console.info(`[fynancer] bank sync: ${r.syncedRows} new rows`);
			if (r?.embedded) console.info(`[fynancer] AI: ${r.embedded} transactions embedded`);
			if (r?.aiSuggested) console.info(`[fynancer] AI: ${r.aiSuggested} category suggestions`);
			if (r?.aiError) console.warn(`[fynancer] AI: ${r.aiError}`);
			for (const e of r?.syncErrors ?? []) console.warn(`[fynancer] bank sync: ${e}`);
			if (r?.alertsEmailed) console.info(`[fynancer] ${r.alertsEmailed} alerts emailed`);
			for (const e of [r?.reportEmailError, r?.alertsError].filter(Boolean))
				console.warn(`[fynancer] email: ${e}`);
		} catch (e) {
			console.error('[fynancer] scheduled job failed', e);
		}
	};
	setTimeout(tick, 60 * 1000);
	setInterval(tick, HOUR).unref();
}
