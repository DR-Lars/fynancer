import { and, eq, isNull, or } from 'drizzle-orm';
import type { Db } from '../db';
import { accounts, securities, securityTransactions, transactions, transfers } from '../db/schema';
import { normaliseSymbol } from '../import/keytradePortfolio';
import { refreshDerived } from './categorize';

export class LinkError extends Error {}

export interface LinkInput {
	transactionId: number;
	/** The account the money went to (or came from): investment, pension, savings… */
	accountId: number;
	/** For an investment account: the fund bought or sold (existing id, or a new one). */
	securityId?: number;
	newSecurity?: { symbol: string; name: string };
	/** Units bought or sold, if known. */
	quantity?: string;
}

/**
 * Couples a bank transaction to one of your accounts that isn't (fully) imported, such as the
 * Keytrade portfolio or a pension savings fund. It becomes a transfer confirmed by you, so it
 * no longer counts as spending, and it adds to that account's value. For an investment account
 * it can also record the fund purchase (cost basis before the first portfolio export).
 */
export async function linkTransaction(db: Db, input: LinkInput): Promise<void> {
	await db.transaction(async (tx) => {
		const [t] = await tx
			.select()
			.from(transactions)
			.where(eq(transactions.id, input.transactionId));
		if (!t) throw new LinkError('Transaction not found.');
		if (t.status !== 'booked') throw new LinkError('A refused payment cannot be linked.');
		const [from] = await tx.select().from(accounts).where(eq(accounts.id, t.accountId));
		const [target] = await tx.select().from(accounts).where(eq(accounts.id, input.accountId));
		if (!target || !target.isOwn) throw new LinkError('Choose one of your own accounts.');
		if (target.id === t.accountId)
			throw new LinkError('That is the account the transaction is on.');
		if ((from.role === 'business') !== (target.role === 'business')) {
			throw new LinkError(
				'Money between a personal and a business account is income or spending, not a transfer.'
			);
		}

		// Replace whatever transfer this transaction was part of.
		await unlinkInside(tx as unknown as Db, t.id);
		await tx
			.delete(transfers)
			.where(or(eq(transfers.outTransactionId, t.id), eq(transfers.inTransactionId, t.id)));

		const out = t.amountCents < 0;
		await tx.insert(transfers).values({
			outTransactionId: out ? t.id : null,
			inTransactionId: out ? null : t.id,
			outAccountId: out ? t.accountId : target.id,
			inAccountId: out ? target.id : t.accountId,
			status: 'confirmed',
			manual: true,
			reason: out
				? `${from.name} → ${target.name}: linked by you`
				: `${target.name} → ${from.name}: linked by you`
		});

		let securityId = input.securityId;
		if (!securityId && input.newSecurity?.symbol && input.newSecurity.name) {
			const symbol = normaliseSymbol(input.newSecurity.symbol);
			const [row] = await tx
				.insert(securities)
				.values({ symbol, name: input.newSecurity.name.trim() })
				.onConflictDoUpdate({ target: securities.symbol, set: { symbol } })
				.returning({ id: securities.id });
			securityId = row.id;
		}
		if (securityId) {
			await tx.insert(securityTransactions).values({
				accountId: target.id,
				securityId,
				batchId: null,
				transactionId: t.id,
				date: t.bookingDate,
				valueDate: t.valueDate,
				type: out ? 'Buy' : 'Sell',
				quantity:
					input.quantity && Number.isFinite(Number(input.quantity))
						? String(Number(input.quantity))
						: '0',
				price: null,
				fxRate: null,
				amountCents: Math.abs(t.amountCents),
				dedupHash: `link:${t.id}`
			});
		}
	});
	await refreshDerived(db);
}

async function unlinkInside(db: Db, transactionId: number) {
	await db
		.delete(securityTransactions)
		.where(eq(securityTransactions.transactionId, transactionId));
	await db
		.delete(transfers)
		.where(
			and(
				eq(transfers.manual, true),
				or(
					and(eq(transfers.outTransactionId, transactionId), isNull(transfers.inTransactionId)),
					and(eq(transfers.inTransactionId, transactionId), isNull(transfers.outTransactionId))
				)
			)
		);
}

/** Removes a link made by hand; automatic detection decides again. */
export async function unlinkTransaction(db: Db, transactionId: number): Promise<void> {
	await db.transaction((tx) => unlinkInside(tx as unknown as Db, transactionId));
	await refreshDerived(db);
}

/** The fund purchase recorded from this transaction, if any. */
export async function linkedTrade(db: Db, transactionId: number) {
	const [row] = await db
		.select({
			quantity: securityTransactions.quantity,
			symbol: securities.symbol,
			name: securities.name,
			type: securityTransactions.type
		})
		.from(securityTransactions)
		.innerJoin(securities, eq(securities.id, securityTransactions.securityId))
		.where(eq(securityTransactions.transactionId, transactionId));
	return row ?? null;
}

export async function listSecurities(db: Db) {
	return db
		.select({ id: securities.id, symbol: securities.symbol, name: securities.name })
		.from(securities)
		.orderBy(securities.name);
}
