/**
 * Phase 5.1: the service layer as a fixed set of read-only tools, for the built-in chat
 * (5.3) and the MCP server (5.2). The model never writes SQL: it can only call these.
 *
 * Every call runs in a READ ONLY transaction, so even a bug in a service can't change data.
 * Results go through forModel(): amounts in euros instead of cents, dates as text.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db';
import { listAccounts } from '../services/accounts';
import { listAlerts } from '../services/alerts';
import { listConnections } from '../services/bankSync';
import { currentBalances } from '../services/balances';
import { budgetMonth } from '../services/budgets';
import { listCategories } from '../services/categories';
import { monthlyTotals, spendingByCategory } from '../services/dashboard';
import { listDocuments } from '../services/documents';
import { forecast } from '../services/forecast';
import { netWorth, newestDataDate } from '../services/netWorth';
import { currentPositions } from '../services/portfolio';
import { listRecurring } from '../services/recurring';
import { buildReport, getReport, monthEnd } from '../services/report';
import { accountEnvelopes, pensionYears, putAsideByRole } from '../services/savings';
import { listPeople } from '../services/shared';
import { taxYear, taxYears } from '../services/taxTags';
import { listTransactions } from '../services/transactions';

export class ToolError extends Error {}

const date = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/)
	.describe('YYYY-MM-DD');
const month = z
	.string()
	.regex(/^\d{4}-\d{2}$/)
	.describe('YYYY-MM');

export interface Tool<S extends z.ZodObject = z.ZodObject> {
	name: string;
	description: string;
	input: S;
	run(db: Db, args: z.infer<S>): Promise<unknown>;
}

const tool = <S extends z.ZodObject>(t: Tool<S>) => t as unknown as Tool;

/** Converts a result for a model: *Cents → euros, Dates → text, Maps → objects. */
export function forModel(v: unknown): unknown {
	if (v === null || v === undefined) return v ?? null;
	if (v instanceof Date) return v.toISOString();
	if (v instanceof Map) return forModel(Object.fromEntries(v));
	if (Array.isArray(v)) return v.map(forModel);
	if (typeof v === 'object') {
		const out: Record<string, unknown> = {};
		for (const [k, val] of Object.entries(v)) {
			if (/(^c|C)ents$/.test(k) && (typeof val === 'number' || val === null)) {
				out[k === 'cents' ? 'eur' : k.replace(/Cents$/, '') + 'Eur'] =
					val === null ? null : Math.round(val) / 100;
			} else out[k] = forModel(val);
		}
		return out;
	}
	if (typeof v === 'bigint') return Number(v);
	return v;
}

const monthStart = (d: string) => d.slice(0, 7) + '-01';

/** Default period: the month of the newest data. */
async function period(db: Db, from?: string, to?: string) {
	if (from && to) return { from, to };
	const end = await newestDataDate(db);
	return { from: from ?? monthStart(end), to: to ?? end };
}

async function resolveCategory(db: Db, q: string | number | undefined) {
	if (q === undefined || q === '') return undefined;
	if (q === 'none' || q === 'uncategorised') return 'none' as const;
	const cats = await listCategories(db);
	if (typeof q === 'number' || /^\d+$/.test(q)) {
		const c = cats.find((x) => x.id === Number(q));
		if (c) return c.id;
	}
	const s = String(q).toLowerCase();
	const c =
		cats.find((x) => x.name.toLowerCase() === s || x.label.toLowerCase() === s) ??
		cats.find((x) => x.label.toLowerCase().includes(s));
	if (!c)
		throw new ToolError(`No category "${q}". Categories: ${cats.map((x) => x.label).join(', ')}`);
	return c.id;
}

async function resolveAccount(db: Db, q: string | number | undefined) {
	if (q === undefined || q === '') return undefined;
	const accs = await listAccounts(db);
	const s = String(q).toLowerCase().replace(/\s+/g, '');
	const a =
		accs.find((x) => String(x.id) === s) ??
		accs.find((x) => x.name.toLowerCase().replace(/\s+/g, '') === s) ??
		accs.find(
			(x) =>
				x.name.toLowerCase().replace(/\s+/g, '').includes(s) ||
				x.bank.toLowerCase() === s ||
				(x.iban ?? '').toLowerCase().endsWith(s)
		);
	if (!a) throw new ToolError(`No account "${q}". Accounts: ${accs.map((x) => x.name).join(', ')}`);
	return a.id;
}

export const TOOLS: Tool[] = [
	tool({
		name: 'overview',
		description:
			'Start here. The date range of the imported data (the newest date is "now" for all figures), the accounts with their bank, role (main / short_term / long_term savings / business / other), type and current balance, and the categories.',
		input: z.object({}),
		async run(db) {
			const [accs, bal, cats, [range]] = await Promise.all([
				listAccounts(db),
				currentBalances(db),
				listCategories(db),
				db.execute<{ first: string | null; last: string | null }>(
					sql`select min(booking_date)::text as first, max(booking_date)::text as last from transactions`
				)
			]);
			return {
				dataFrom: range?.first ?? null,
				dataUntil: await newestDataDate(db),
				accounts: accs.map((a) => ({
					id: a.id,
					name: a.name,
					bank: a.bank,
					type: a.type,
					role: a.role,
					own: a.isOwn,
					balanceCents: bal.get(a.id)?.cents ?? null,
					balanceDate: bal.get(a.id)?.date ?? null,
					balanceEstimated: bal.get(a.id)?.estimated ?? null
				})),
				categories: cats.filter((c) => c.kind !== 'transfer').map((c) => c.label),
				notes: [
					'Business accounts are left out of personal income, spending and net worth.',
					'Income and spending count only your own part of shared costs.',
					'Transfers between own accounts are neither income nor spending.'
				]
			};
		}
	}),
	tool({
		name: 'monthly_totals',
		description:
			'Personal income, spending and net per month between two dates (spending is negative). Defaults to the last 12 months of data.',
		input: z.object({ from: date.optional(), to: date.optional() }),
		async run(db, a) {
			const end = await newestDataDate(db);
			const start = new Date(end.slice(0, 7) + '-01T00:00:00Z');
			start.setUTCMonth(start.getUTCMonth() - 11);
			const from = a.from ?? start.toISOString().slice(0, 10);
			const rows = await monthlyTotals(db, from, a.to ?? end);
			return rows.map((r) => ({ ...r, netCents: r.incomeCents + r.expenseCents }));
		}
	}),
	tool({
		name: 'spending_by_category',
		description:
			'Personal spending per main category in a period (positive numbers = spent). Defaults to the month of the newest data.',
		input: z.object({ from: date.optional(), to: date.optional() }),
		async run(db, a) {
			const p = await period(db, a.from, a.to);
			const rows = await spendingByCategory(db, p.from, p.to);
			return { ...p, categories: rows };
		}
	}),
	tool({
		name: 'compare_periods',
		description:
			'Compare two periods: income, spending and spending per main category side by side, with the difference (b − a).',
		input: z.object({ aFrom: date, aTo: date, bFrom: date, bTo: date }),
		async run(db, a) {
			const total = async (from: string, to: string) => {
				const t = await listTransactions(db, { from, to, pageSize: 1 });
				return { incomeCents: t.incomeCents, expenseCents: t.expenseCents };
			};
			const [ta, tb, ca, cb] = await Promise.all([
				total(a.aFrom, a.aTo),
				total(a.bFrom, a.bTo),
				spendingByCategory(db, a.aFrom, a.aTo),
				spendingByCategory(db, a.bFrom, a.bTo)
			]);
			const names = [...new Set([...ca, ...cb].map((c) => c.name))];
			const spent = (l: typeof ca, n: string) => l.find((c) => c.name === n)?.cents ?? 0;
			return {
				a: { from: a.aFrom, to: a.aTo, ...ta },
				b: { from: a.bFrom, to: a.bTo, ...tb },
				categories: names
					.map((n) => ({
						name: n,
						aCents: spent(ca, n),
						bCents: spent(cb, n),
						differenceCents: spent(cb, n) - spent(ca, n)
					}))
					.sort((x, y) => Math.abs(y.differenceCents) - Math.abs(x.differenceCents))
			};
		}
	}),
	tool({
		name: 'find_transactions',
		description:
			'Search transactions. Filters: text (counterparty, description), category (name like "Food" or "Food › Groceries", or "uncategorised"), account (name or bank), direction (in/out), dates, amount range in euros (absolute value). Returns the totals of everything that matches and the newest matching rows (myAmount = your own part).',
		input: z.object({
			search: z.string().optional(),
			category: z.string().optional(),
			account: z.string().optional(),
			direction: z.enum(['in', 'out']).optional(),
			from: date.optional(),
			to: date.optional(),
			minEur: z.number().optional(),
			maxEur: z.number().optional(),
			limit: z.number().int().min(1).max(100).optional()
		}),
		async run(db, a) {
			const filter = {
				search: a.search,
				category: await resolveCategory(db, a.category),
				accountId: await resolveAccount(db, a.account),
				direction: a.direction,
				from: a.from,
				to: a.to
			};
			const limit = a.limit ?? 25;
			const amountOk = (cents: number) =>
				(a.minEur === undefined || Math.abs(cents) >= a.minEur * 100) &&
				(a.maxEur === undefined || Math.abs(cents) <= a.maxEur * 100);
			const ranged = a.minEur !== undefined || a.maxEur !== undefined;
			const res = await listTransactions(db, { ...filter, pageSize: ranged ? 500 : limit });
			const rows = res.rows.filter((r) => amountOk(r.amountCents));
			return {
				matching: ranged ? rows.length : res.total,
				...(ranged
					? {
							note: 'With an amount range, totals cover the 500 newest matches only.',
							incomeCents: rows
								.filter((r) => r.myAmountCents > 0)
								.reduce((s, r) => s + r.myAmountCents, 0),
							expenseCents: rows
								.filter((r) => r.myAmountCents < 0)
								.reduce((s, r) => s + r.myAmountCents, 0)
						}
					: { incomeCents: res.incomeCents, expenseCents: res.expenseCents }),
				rows: rows.slice(0, limit).map((r) => ({
					id: r.id,
					date: r.bookingDate,
					account: r.accountName,
					amountCents: r.amountCents,
					myAmountCents: r.myAmountCents,
					counterparty: r.counterpartyName,
					description: r.description?.slice(0, 140) ?? null,
					categories: r.categories.map((c) => c.label),
					status: r.status
				}))
			};
		}
	}),
	tool({
		name: 'list_recurring',
		description:
			'Recurring payments, subscriptions, income and fixed transfers between own accounts: amount, interval, yearly cost, next date, status (active / late / ended) and price changes.',
		input: z.object({ includeEnded: z.boolean().optional() }),
		async run(db, a) {
			const rows = await listRecurring(db);
			return rows
				.filter((r) => a.includeEnded || r.status !== 'ended')
				.map((r) => ({
					label: r.label,
					account: r.accountName,
					business: r.accountRole === 'business',
					direction: r.direction,
					interval: r.interval,
					lastAmountCents: r.lastAmountCents,
					previousAmountCents: r.previousAmountCents,
					yearlyCents: r.yearlyCents,
					lastDate: r.lastDate,
					nextDate: r.nextDate,
					status: r.status,
					transferBetweenOwnAccounts: r.isTransfer,
					category: r.categoryName
				}));
		}
	}),
	tool({
		name: 'account_envelopes',
		description:
			"Lars's accounts are his envelopes (main, short-term savings, long-term savings, business). Per account and month: money in from own accounts, out to them, paid directly from it, put aside and the monthly target. Also the total put aside per role.",
		input: z.object({ months: z.number().int().min(1).max(24).optional() }),
		async run(db, a) {
			const end = await newestDataDate(db);
			const n = a.months ?? 6;
			const envs = await accountEnvelopes(db, end.slice(0, 7), n);
			const from = (() => {
				const d = new Date(end.slice(0, 7) + '-01T00:00:00Z');
				d.setUTCMonth(d.getUTCMonth() - (n - 1));
				return d.toISOString().slice(0, 10);
			})();
			const role = await putAsideByRole(db, from, end);
			// The envelope figures are cents without a "Cents" suffix: name them for the model.
			const flows = ['inFromOwn', 'outToOwn', 'income', 'spent', 'putAside', 'balance'] as const;
			return {
				envelopes: envs.map((e) => ({
					name: e.name,
					role: e.role,
					targetCents: e.targetCents,
					averagePutAsideCents: e.averagePutAside,
					monthsOnTarget: e.monthsOnTarget,
					totalSpentDirectlyCents: e.totalSpent,
					months: e.months.map((m) =>
						Object.fromEntries([['month', m.month], ...flows.map((f) => [`${f}Cents`, m[f]])])
					)
				})),
				putAsideByRole: { shortTermCents: role.shortTerm, longTermCents: role.longTerm }
			};
		}
	}),
	tool({
		name: 'budget_month',
		description:
			'Budgets per category for one month: budget, spent, left, and how far the month is. Defaults to the month of the newest data.',
		input: z.object({
			month: month.optional(),
			scope: z.enum(['personal', 'main']).optional()
		}),
		async run(db, a) {
			const m = a.month ?? (await newestDataDate(db)).slice(0, 7);
			return budgetMonth(db, m, a.scope ?? 'personal');
		}
	}),
	tool({
		name: 'pension_year',
		description:
			'Pension savings (pensioensparen) for a calendar year: paid, yearly maximum, left, and the expected tax reduction.',
		input: z.object({ year: z.number().int().optional() }),
		async run(db, a) {
			return pensionYears(db, a.year ?? Number((await newestDataDate(db)).slice(0, 4)));
		}
	}),
	tool({
		name: 'list_alerts',
		description:
			'Alerts: unusually large payments, new counterparties, possible duplicates, refused payments, price increases, missing recurring payments, savings below target, over budget, bank sync consent ending…',
		input: z.object({ view: z.enum(['open', 'dismissed', 'all']).optional() }),
		async run(db, a) {
			return (await listAlerts(db, a.view ?? 'open', 50)).map((x) => ({
				date: x.date,
				type: x.type,
				severity: x.severity,
				title: x.title,
				detail: x.detail,
				amountCents: x.amountCents,
				account: x.accountName,
				status: x.status
			}));
		}
	}),
	tool({
		name: 'tax_year',
		description:
			'Belgian tax return overview for an income year: tagged gifts, childcare, pension savings… per tax code, what counts and the estimated tax reduction.',
		input: z.object({ year: z.number().int().optional() }),
		async run(db, a) {
			const years = await taxYears(db);
			const y = a.year ?? years[0] ?? Number((await newestDataDate(db)).slice(0, 4));
			return { availableYears: years, ...(await taxYear(db, y)), year: y };
		}
	}),
	tool({
		name: 'shared_balances',
		description:
			'Shared costs: per person what they owe Lars (positive) or what he owes them (negative).',
		input: z.object({}),
		async run(db) {
			return listPeople(db);
		}
	}),
	tool({
		name: 'list_documents',
		description:
			'Receipts, invoices and tax certificates: unlinked (waiting for a transaction), linked, or all.',
		input: z.object({ view: z.enum(['unlinked', 'linked', 'all']).optional() }),
		async run(db, a) {
			const docs = await listDocuments(db, a.view ?? 'unlinked');
			return docs.slice(0, 50);
		}
	}),
	tool({
		name: 'monthly_report',
		description:
			'The monthly report of a month (income, spending, changes vs earlier months, budgets, savings, net worth, subscriptions, alerts). Uses the saved report when there is one.',
		input: z.object({ month: month.optional() }),
		async run(db, a) {
			let m = a.month;
			if (!m) {
				const end = await newestDataDate(db);
				m = end === monthEnd(end.slice(0, 7)) ? end.slice(0, 7) : prevMonth(end.slice(0, 7));
			}
			return (await getReport(db, m))?.content ?? (await buildReport(db, m));
		}
	}),
	tool({
		name: 'forecast',
		description:
			'Cash-flow forecast for the personal cash accounts: starting balance, expected recurring payments and income, balance at each month end and the lowest point.',
		input: z.object({ months: z.number().int().min(1).max(12).optional() }),
		async run(db, a) {
			const f = await forecast(db, a.months ?? 3);
			if (!f) return { note: 'No personal cash account with a known balance.' };
			return { ...f, items: f.items.slice(0, 60) };
		}
	}),
	tool({
		name: 'portfolio_summary',
		description:
			'Investment holdings (Keytrade): per fund the units, invested amount, value and return.',
		input: z.object({}),
		async run(db) {
			return currentPositions(db);
		}
	}),
	tool({
		name: 'net_worth',
		description:
			'Personal net worth at each month end (business accounts shown but not counted), with the value per account.',
		input: z.object({ months: z.number().int().min(2).max(60).optional() }),
		async run(db, a) {
			const nw = await netWorth(db, a.months ?? 12);
			return {
				points: nw.points.map((p) => ({
					date: p.date,
					cents: p.cents,
					accounts: p.details.filter((d) => d.cents !== null)
				})),
				accounts: nw.series
			};
		}
	}),
	tool({
		name: 'bank_sync_status',
		description: 'Automatic bank sync: connected banks, when access ends, last sync and errors.',
		input: z.object({}),
		async run(db) {
			return (await listConnections(db)).map((c) => ({
				bank: c.aspspName,
				status: c.status,
				accessUntil: c.validUntil,
				lastSync: c.lastSyncAt,
				lastError: c.lastError,
				accounts: c.accounts.map((x) => ({ name: x.accountName, syncedUntil: x.syncedUntil }))
			}));
		}
	})
];

function prevMonth(ym: string) {
	const d = new Date(ym + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() - 1);
	return d.toISOString().slice(0, 7);
}

const byName = new Map(TOOLS.map((t) => [t.name, t]));

/** JSON schema of a tool's input (for OpenAI-style function calling and MCP). */
export function inputSchema(t: Tool): Record<string, unknown> {
	const { $schema: _, ...schema } = z.toJSONSchema(t.input) as Record<string, unknown>;
	return schema;
}

export const MAX_RESULT_CHARS = 24_000;

/**
 * Runs a tool by name with arguments from a model, read-only. Returns JSON text; errors are
 * returned as text too (the model can correct itself), never thrown.
 */
export async function callTool(
	db: Db,
	name: string,
	args: unknown
): Promise<{ ok: boolean; text: string }> {
	const t = byName.get(name);
	if (!t)
		return {
			ok: false,
			text: `Unknown tool "${name}". Tools: ${TOOLS.map((x) => x.name).join(', ')}`
		};
	const parsed = t.input.safeParse(args ?? {});
	if (!parsed.success) {
		return {
			ok: false,
			text: `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`
		};
	}
	try {
		const result = await db.transaction(async (tx) => {
			await tx.execute(sql`set transaction read only`);
			return t.run(tx as unknown as Db, parsed.data);
		});
		let text = JSON.stringify(forModel(result));
		if (text.length > MAX_RESULT_CHARS)
			text =
				text.slice(0, MAX_RESULT_CHARS) + '… [cut off: ask for a shorter period or fewer rows]';
		return { ok: true, text };
	} catch (e) {
		if (e instanceof ToolError) return { ok: false, text: e.message };
		return { ok: false, text: `${name} failed: ${(e as Error).message}` };
	}
}
