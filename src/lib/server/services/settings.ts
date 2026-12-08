import { eq } from 'drizzle-orm';
import type { Db } from '../db';
import { settings } from '../db/schema';

/** Reads a settings object, filling in defaults for anything missing or of the wrong type. */
export async function getSettings<T extends object>(db: Db, key: string, defaults: T): Promise<T> {
	const [row] = await db.select().from(settings).where(eq(settings.key, key));
	const stored = (row?.value ?? {}) as Record<string, unknown>;
	const out = { ...defaults } as Record<string, unknown>;
	for (const [k, v] of Object.entries(defaults)) {
		if (typeof stored[k] === typeof v) out[k] = stored[k];
	}
	return out as T;
}

export async function saveSettings<T extends object>(db: Db, key: string, value: T): Promise<void> {
	await db
		.insert(settings)
		.values({ key, value })
		.onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
}
