import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { config } from '../config';
import { createDb, type Db } from './index';

let instance: Db | undefined;

/** The app-wide database connection (SvelteKit runtime only). */
export function db(): Db {
	if (!instance) {
		instance = createDb(config().DATABASE_URL).db;
	}
	return instance;
}

/** Applies pending migrations from ./drizzle. Called once at server start. */
export async function runMigrations(): Promise<void> {
	await migrate(db(), { migrationsFolder: 'drizzle' });
}
