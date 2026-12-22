/** Alert types and their labels (shared by the server and the pages). */

export type AlertType =
	| 'large_amount'
	| 'new_counterparty'
	| 'duplicate'
	| 'refused'
	| 'price_up'
	| 'late'
	| 'balance_break'
	| 'long_term_spent'
	| 'below_target'
	| 'over_budget'
	| 'pension_behind'
	| 'consent_expiring';

export const ALERT_TYPE_LABELS: Record<AlertType, string> = {
	large_amount: 'Unusually large',
	new_counterparty: 'New counterparty',
	duplicate: 'Possible duplicate',
	refused: 'Refused payment',
	price_up: 'Price went up',
	late: "Didn't arrive",
	balance_break: 'Missing rows',
	long_term_spent: 'Long-term savings used',
	below_target: 'Below target',
	over_budget: 'Over budget',
	pension_behind: 'Pension savings behind',
	consent_expiring: 'Bank sync consent'
};
