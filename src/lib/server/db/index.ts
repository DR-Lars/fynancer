import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type Db = PostgresJsDatabase<typeof schema>;

export function createDb(url: string): { db: Db; client: postgres.Sql } {
	// onnotice: Postgres NOTICEs (e.g. "already exists, skipping" during migrations) are not errors.
	const client = postgres(url, { max: 10, onnotice: () => {} });
	return { db: drizzle(client, { schema }), client };
}

export { schema };
