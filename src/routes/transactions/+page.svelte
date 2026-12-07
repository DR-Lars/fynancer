<script lang="ts">
	import { page } from '$app/state';
	import { formatCents, formatDate, formatIban } from '$lib/format';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	function pageHref(n: number) {
		const params = new URLSearchParams(page.url.searchParams);
		params.set('page', String(n));
		return `?${params}`;
	}
</script>

<svelte:head><title>Transactions · Fynancer</title></svelte:head>

<h1 class="mb-6 text-2xl font-semibold">Transactions</h1>

{#if data.accounts.length === 0}
	<p class="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
		No transactions yet. <a href="/import" class="underline">Import a bank export</a> to get started.
	</p>
{:else}
	<form method="GET" class="mb-4 flex flex-wrap items-end gap-3 text-sm">
		<label>
			<span class="block text-slate-500">Account</span>
			<select name="account" class="rounded-md border-slate-300 text-sm">
				<option value="">All accounts</option>
				{#each data.accounts as a (a.id)}
					<option value={String(a.id)} selected={data.filter.accountId === a.id}>{a.name}</option>
				{/each}
			</select>
		</label>
		<label>
			<span class="block text-slate-500">From</span>
			<input
				type="date"
				name="from"
				value={data.filter.from ?? ''}
				class="rounded-md border-slate-300 text-sm"
			/>
		</label>
		<label>
			<span class="block text-slate-500">To</span>
			<input
				type="date"
				name="to"
				value={data.filter.to ?? ''}
				class="rounded-md border-slate-300 text-sm"
			/>
		</label>
		<label class="grow">
			<span class="block text-slate-500">Search</span>
			<input
				name="q"
				value={data.filter.search ?? ''}
				placeholder="Description, counterparty, IBAN, type"
				class="w-full rounded-md border-slate-300 text-sm"
			/>
		</label>
		<button class="rounded-md bg-slate-900 px-4 py-2 text-white">Filter</button>
		<a href="/transactions" class="px-2 py-2 text-slate-500 hover:underline">Reset</a>
	</form>

	<div class="mb-4 flex gap-6 text-sm">
		<span>{data.total} transactions</span>
		<span class="text-emerald-700">In {formatCents(data.incomeCents)}</span>
		<span class="text-red-700">Out {formatCents(data.expenseCents)}</span>
		<span>Net {formatCents(data.incomeCents + data.expenseCents)}</span>
		<span class="text-slate-400">(transfers between your own accounts are not excluded yet)</span>
	</div>

	<table class="w-full rounded-xl bg-white text-sm">
		<thead class="text-left text-slate-500">
			<tr>
				<th class="p-2">Date</th><th>Account</th><th>Type</th><th>Counterparty</th><th
					>Description</th
				>
				<th class="p-2 text-right">Amount</th><th class="p-2 text-right">Balance</th>
			</tr>
		</thead>
		<tbody>
			{#each data.rows as t (t.id)}
				<tr class="border-t border-slate-100 {t.status === 'rejected' ? 'text-slate-400' : ''}">
					<td class="p-2 whitespace-nowrap">{formatDate(t.bookingDate)}</td>
					<td class="whitespace-nowrap">{t.accountName}</td>
					<td>{t.transactionType ?? ''}</td>
					<td>
						{t.counterpartyName ?? ''}
						{#if t.counterpartyIban}<span class="block text-xs text-slate-400"
								>{formatIban(t.counterpartyIban)}</span
							>{/if}
					</td>
					<td class="max-w-md">
						<span class="line-clamp-2">{t.description ?? ''}</span>
						{#if t.status === 'rejected'}
							<span class="text-xs font-medium text-amber-700"
								>Refused{t.statusReason ? `: ${t.statusReason}` : ''}</span
							>
						{/if}
					</td>
					<td
						class="p-2 text-right whitespace-nowrap tabular-nums {t.status === 'rejected'
							? 'line-through'
							: t.amountCents < 0
								? 'text-red-700'
								: 'text-emerald-700'}"
					>
						{formatCents(t.amountCents, t.currency)}
					</td>
					<td class="p-2 text-right whitespace-nowrap text-slate-400 tabular-nums">
						{t.balanceAfterCents !== null ? formatCents(t.balanceAfterCents, t.currency) : ''}
					</td>
				</tr>
			{/each}
		</tbody>
	</table>

	{#if data.pages > 1}
		<nav class="mt-4 flex items-center gap-4 text-sm">
			{#if data.page > 1}<a href={pageHref(data.page - 1)} class="underline">← Previous</a>{/if}
			<span>Page {data.page} of {data.pages}</span>
			{#if data.page < data.pages}<a href={pageHref(data.page + 1)} class="underline">Next →</a
				>{/if}
		</nav>
	{/if}
{/if}
