<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate } from '$lib/format';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	type Series = (typeof data.series)[number];

	const order = { active: 0, late: 1, ended: 2 } as const;
	const byStatus = (a: Series, b: Series) =>
		order[a.status] - order[b.status] || a.nextDate.localeCompare(b.nextDate);
	const sorted = (dir: 'in' | 'out') =>
		data.series.filter((s) => !s.isTransfer && s.direction === dir).sort(byStatus);
	const payments = $derived(sorted('out'));
	const income = $derived(sorted('in'));
	// Fixed amounts moved between your own accounts. When both accounts are imported, a
	// transfer shows up on both (out of one, into the other).
	const transfers = $derived(data.series.filter((s) => s.isTransfer).sort(byStatus));
	// Tiles: personal only (business accounts are looked at on their own).
	const personal = (s: Series) => s.accountRole !== 'business' && s.status !== 'ended';
	const activeOut = $derived(payments.filter(personal));
	const yearlyOut = $derived(activeOut.reduce((s, x) => s + x.yearlyCents, 0));
	const yearlyIn = $derived(income.filter(personal).reduce((s, x) => s + x.yearlyCents, 0));
	const increases = $derived(
		activeOut.filter(
			(s) => s.previousAmountCents !== null && s.lastAmountCents < s.previousAmountCents
		)
	);

	const every: Record<string, string> = {
		weekly: 'every week',
		monthly: 'every month',
		quarterly: 'every quarter',
		yearly: 'every year'
	};
	const statusStyle: Record<string, string> = {
		active: 'bg-emerald-50 text-emerald-800',
		late: 'bg-amber-50 text-amber-800',
		ended: 'bg-slate-100 text-slate-500'
	};
	const statusText: Record<string, string> = {
		active: 'active',
		late: '⚠ late',
		ended: 'stopped'
	};
</script>

<svelte:head><title>Recurring · Fynancer</title></svelte:head>

<div class="mb-2 flex items-center justify-between">
	<h1 class="text-2xl font-semibold">Recurring payments and income</h1>
	<form method="POST" action="?/restore" use:enhance>
		<button class="text-sm text-slate-500 hover:underline">Show hidden again</button>
	</form>
</div>
<p class="mb-6 text-sm text-slate-500">
	Detected automatically: the same counterparty and a similar amount (within 25 %) at a regular
	interval.
	<em>Late</em> means the next payment should already be in your latest import; <em>stopped</em> means
	more than one interval has passed.
</p>

<div class="mb-6 grid gap-4 sm:grid-cols-3">
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-xs text-slate-500">Recurring costs (personal)</p>
		<p class="mt-1 text-xl font-semibold tabular-nums">
			{formatCents(-Math.round(yearlyOut / 12))}
			<span class="text-sm font-normal text-slate-500">/ month</span>
		</p>
		<p class="text-xs text-slate-400">
			{formatCents(-yearlyOut)} per year · {activeOut.length} payments
		</p>
	</div>
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-xs text-slate-500">Recurring income</p>
		<p class="mt-1 text-xl font-semibold tabular-nums">
			{formatCents(Math.round(yearlyIn / 12))}
			<span class="text-sm font-normal text-slate-500">/ month</span>
		</p>
	</div>
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-xs text-slate-500">Price increases</p>
		<p class="mt-1 text-xl font-semibold tabular-nums {increases.length ? 'text-amber-700' : ''}">
			{increases.length}
		</p>
		{#if increases.length}<p class="truncate text-xs text-slate-400">
				{increases.map((s) => s.label).join(', ')}
			</p>{/if}
	</div>
</div>

{#snippet list(rows: Series[], title: string)}
	<h2 class="mb-2 text-lg font-semibold">{title} ({rows.length})</h2>
	{#if rows.length === 0}
		<p class="mb-8 text-sm text-slate-500">Nothing detected yet.</p>
	{:else}
		<table class="mb-8 w-full rounded-xl bg-white text-sm">
			<thead class="text-left text-slate-500">
				<tr
					><th class="p-2">What</th><th>How often</th><th>Category</th><th>Next</th><th
						class="text-right">Amount</th
					><th class="text-right">Per year</th><th></th></tr
				>
			</thead>
			<tbody>
				{#each rows as s (s.id)}
					<tr
						class="border-t border-slate-100 align-top {s.status === 'ended'
							? 'text-slate-400'
							: ''}"
					>
						<td class="p-2">
							<details>
								<summary class="cursor-pointer">{s.label}</summary>
								<ul class="mt-1 text-xs text-slate-500">
									{#each s.payments as p (p.id)}
										<li>
											<a href="/transactions/{p.id}" class="hover:underline"
												>{formatDate(p.bookingDate)} · {formatCents(p.amountCents)}</a
											>
										</li>
									{/each}
								</ul>
							</details>
							<span class="text-xs text-slate-400"
								>{s.accountName}{s.accountRole === 'business' ? ' (business)' : ''} · since {formatDate(
									s.firstDate
								)} · {s.occurrences}×</span
							>
						</td>
						<td class="py-2">{every[s.interval]}</td>
						<td class="py-2">{s.categoryName ?? '–'}</td>
						<td class="py-2 whitespace-nowrap">
							{formatDate(s.nextDate)}
							<span class="ml-1 rounded px-1.5 py-0.5 text-xs {statusStyle[s.status]}"
								>{statusText[s.status]}</span
							>
						</td>
						<td class="p-2 text-right whitespace-nowrap tabular-nums">
							{formatCents(s.lastAmountCents)}
							{#if s.previousAmountCents !== null}
								<span
									class="block text-xs {Math.abs(s.lastAmountCents) >
										Math.abs(s.previousAmountCents) ===
									(s.direction === 'out')
										? 'text-amber-700'
										: 'text-emerald-700'}"
								>
									was {formatCents(s.previousAmountCents)}
								</span>
							{/if}
						</td>
						<td class="p-2 text-right tabular-nums"
							>{s.status === 'ended' ? '–' : formatCents(s.yearlyCents)}</td
						>
						<td class="p-2 text-right">
							<form method="POST" action="?/dismiss" use:enhance>
								<input type="hidden" name="key" value={s.key} />
								<button
									class="text-xs text-slate-500 hover:underline"
									title="Hide this; it won't be detected again">Not recurring</button
								>
							</form>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
{/snippet}

{@render list(payments, 'Payments')}
{@render list(income, 'Income')}
{@render list(transfers, 'Fixed transfers between your accounts')}
