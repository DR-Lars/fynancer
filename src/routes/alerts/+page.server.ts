import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import {
	alertSettings,
	listAlerts,
	markAllSeen,
	saveAlertSettings,
	setAlertStatus,
	type AlertView
} from '$lib/server/services/alerts';
import type { AlertSettings } from '$lib/server/services/alertsDetect';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const v = url.searchParams.get('view');
	const view: AlertView = v === 'dismissed' ? 'dismissed' : 'open';
	const [alerts, settings] = await Promise.all([listAlerts(db(), view), alertSettings(db())]);
	return { view, alerts, settings };
};

const ids = (form: FormData) =>
	form
		.getAll('id')
		.map(Number)
		.filter((n) => Number.isInteger(n) && n > 0);

/** Euro input ("250" or "12,50") → cents. */
const cents = (v: FormDataEntryValue | null) => {
	const n = Number(
		String(v ?? '')
			.replace(/\./g, '')
			.replace(',', '.')
	);
	return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
const num = (v: FormDataEntryValue | null) => {
	const n = Number(String(v ?? '').replace(',', '.'));
	return Number.isFinite(n) && n > 0 ? n : null;
};

export const actions: Actions = {
	seen: async ({ request }) => setAlertStatus(db(), ids(await request.formData()), 'seen'),
	dismiss: async ({ request }) => setAlertStatus(db(), ids(await request.formData()), 'dismissed'),
	restore: async ({ request }) => setAlertStatus(db(), ids(await request.formData()), 'seen'),
	allSeen: async () => markAllSeen(db()),
	settings: async ({ request }) => {
		const f = await request.formData();
		const s: Partial<AlertSettings> = {
			lookbackDays: num(f.get('lookbackDays')) ?? undefined,
			largeMultiplier: num(f.get('largeMultiplier')) ?? undefined,
			largeMinExtraCents: cents(f.get('largeMinExtra')) ?? undefined,
			newCounterpartyMinCents: cents(f.get('newCounterpartyMin')) ?? undefined,
			duplicateDays: num(f.get('duplicateDays')) ?? undefined,
			duplicateMinCents: cents(f.get('duplicateMin')) ?? undefined,
			priceUpMinPct: num(f.get('priceUpMinPct')) ?? undefined
		};
		if (Object.values(s).some((v) => v === undefined)) {
			return fail(400, { settingsError: 'Fill in every field with a positive number.' });
		}
		await saveAlertSettings(db(), {
			...(s as AlertSettings),
			lookbackDays: Math.round(s.lookbackDays!),
			duplicateDays: Math.round(s.duplicateDays!)
		});
		return { settingsSaved: true };
	}
};
