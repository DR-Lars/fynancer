<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { formatCents, formatDate } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let accountChoice = $state('');
	let busy = $state(false);

	const keepFile: SubmitFunction = () => {
		busy = true;
		return async ({ update }) => {
			await update({ reset: false });
			busy = false;
		};
	};
	const resetAfter: SubmitFunction = () => {
		busy = true;
		return async ({ update }) => {
			await update();
			busy = false;
		};
	};

	const preview = $derived(form && 'preview' in form ? form.preview : undefined);
	const summary = $derived(form && 'summary' in form ? form.summary : undefined);
	const error = $derived(form && 'error' in form ? form.error : undefined);
	const portfolio = $derived(form && 'portfolio' in form ? form.portfolio : undefined);
	const portfolioPreview = $derived(
		form && 'portfolioPreview' in form ? form.portfolioPreview : undefined
	);
</script>

<svelte:head><title>Import · Fynancer</title></svelte:head>

<h1 class="mb-6 text-2xl font-semibold">Import bank export</h1>

<form
	method="POST"
	enctype="multipart/form-data"
	use:enhance={keepFile}
	class="space-y-4 rounded-xl border border-slate-200 bg-white p-6"
>
	<label class="block">
		<span class="text-sm text-slate-600"
			>CSV export from ING, KBC, Hello Bank or Keytrade, or a Keytrade portfolio export (.xlsx)</span
		>
		<input
			type="file"
			name="file"
			accept=".csv,text/csv,.xlsx"
			required
			class="mt-1 block text-sm"
		/>
	</label>

	<label class="block max-w-md">
		<span class="text-sm text-slate-600">
			Account <span class="text-slate-400"
				>(only used when the file has no account number: Keytrade, Keytrade portfolio)</span
			>
		</span>
		<select
			name="account"
			bind:value={accountChoice}
			class="mt-1 block w-full rounded-md border-slate-300 text-sm"
		>
			<option value="">Automatic / last used for this bank</option>
			{#each data.accounts as a (a.id)}
				<option value={String(a.id)}>{a.name}</option>
			{/each}
			<option value="new">+ New account…</option>
		</select>
	</label>
	{#if accountChoice === 'new'}
		<label class="block max-w-md">
			<span class="text-sm text-slate-600">Name of the new account</span>
			<input
				name="newAccountName"
				required
				placeholder="Keytrade current account"
				class="mt-1 block w-full rounded-md border-slate-300 text-sm"
			/>
		</label>
	{/if}

	<div class="flex gap-3">
		<button
			formaction="?/preview"
			disabled={busy}
			class="rounded-md border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50 disabled:opacity-50"
		>
			Preview
		</button>
		<button
			formaction="?/import"
			disabled={busy}
			class="rounded-md bg-slate-900 px-4 py-2 text-sm text-white hover:bg-slate-700 disabled:opacity-50"
		>
			Import
		</button>
	</div>
</form>

{#if error}
	<p class="mt-4 rounded-md bg-red-50 p-4 text-sm whitespace-pre-line text-red-700">{error}</p>
{/if}

{#if summary}
	<div
		class="mt-4 rounded-md p-4 text-sm {summary.alreadyImported
			? 'bg-amber-50 text-amber-800'
			: 'bg-emerald-50 text-emerald-800'}"
	>
		{#if summary.alreadyImported}
			This exact file was imported before. Nothing was added.
		{:else}
			<p>
				<strong>{summary.bankName}:</strong>
				{summary.inserted} new transactions, {summary.duplicates} already known,
				{summary.skipped} skipped{#if summary.rejected}, {summary.rejected} refused payments{/if}.
			</p>
			{#if summary.derived}
				<p class="mt-1">
					{summary.derived.confirmed} transfers between your own accounts recognised{#if summary.derived.suggested},
						<a href="/transfers" class="underline">{summary.derived.suggested} to review</a>{/if}.
					{summary.derived.categorised} transactions categorised by rules.
				</p>
			{/if}
			{#if summary.accounts.length}
				<p class="mt-1">Account: {summary.accounts.map((a) => a.name).join(', ')}</p>
			{/if}
		{/if}
		{#each summary.warnings as w (w)}
			<p class="mt-1 text-amber-700">⚠ {w}</p>
		{/each}
	</div>
{/if}

{#if portfolio}
	<div
		class="mt-4 rounded-md p-4 text-sm {portfolio.alreadyImported
			? 'bg-amber-50 text-amber-800'
			: 'bg-emerald-50 text-emerald-800'}"
	>
		{#if portfolio.alreadyImported}
			This exact file was imported before. Nothing was added.
		{:else}
			<strong>Keytrade portfolio</strong> on {formatDate(portfolio.snapshotDate)}: {portfolio.positions}
			positions worth
			{formatCents(portfolio.marketValueCents)}, {portfolio.transactionsInserted} new transactions ({portfolio.transactionsKnown}
			already known). Account: {portfolio.account?.name}. See
			<a href="/net-worth" class="underline">net worth</a>.
		{/if}
	</div>
{/if}

{#if portfolioPreview}
	<section class="mt-6 rounded-xl border border-slate-200 bg-white p-6">
		<h2 class="text-lg font-semibold">
			Preview: Keytrade portfolio on {formatDate(portfolioPreview.snapshotDate)}
		</h2>
		<p class="mt-1 text-sm text-slate-600">
			{portfolioPreview.positions.length} positions · market value {formatCents(
				portfolioPreview.marketValueCents
			)} ·
			{portfolioPreview.transactionCount} transactions. Pick the investment account above (or create
			one).
		</p>
		<table class="mt-4 w-full text-sm">
			<thead class="text-left text-slate-500"
				><tr
					><th class="py-1">Fund</th><th>Symbol</th><th class="text-right">Quantity</th><th
						class="text-right">Value</th
					></tr
				></thead
			>
			<tbody>
				{#each portfolioPreview.positions as p (p.symbol)}
					<tr class="border-t border-slate-100">
						<td class="py-1">{p.name}</td><td class="text-slate-500">{p.symbol}</td>
						<td class="text-right tabular-nums"
							>{Number(p.quantity).toLocaleString('nl-BE', { maximumFractionDigits: 6 })}</td
						>
						<td class="text-right tabular-nums">{formatCents(p.marketValueCents)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</section>
{/if}

{#if preview}
	<section class="mt-6 rounded-xl border border-slate-200 bg-white p-6">
		<h2 class="text-lg font-semibold">Preview: {preview.bankName}</h2>
		<p class="mt-1 text-sm text-slate-600">
			{preview.transactionCount} transactions from {formatDate(preview.firstDate)} to {formatDate(
				preview.lastDate
			)} · in {formatCents(preview.incomeCents)} · out {formatCents(preview.expenseCents)}
			{#if preview.rejectedCount}
				· {preview.rejectedCount} refused payments (not counted){/if}
			{#if preview.skipped.length}
				· {preview.skipped.length} lines skipped{/if}
		</p>
		{#if preview.needsAccount}
			<p class="mt-2 text-sm text-amber-700">
				This file has no account number. Pick the account above (it's remembered for next time).
			</p>
		{/if}
		{#each preview.warnings as w (w)}
			<p class="mt-2 text-sm text-amber-700">⚠ {w}</p>
		{/each}
		<table class="mt-4 w-full text-sm">
			<thead class="text-left text-slate-500">
				<tr
					><th class="py-1">Line</th><th>Date</th><th>Type</th><th>Counterparty</th><th
						>Description</th
					><th class="text-right">Amount</th></tr
				>
			</thead>
			<tbody>
				{#each preview.rows as r (r.rowNumber)}
					<tr
						class="border-t border-slate-100 {r.status === 'rejected'
							? 'text-slate-400 line-through'
							: ''}"
					>
						<td class="py-1 text-slate-400">{r.rowNumber}</td>
						<td>{formatDate(r.bookingDate)}</td>
						<td>{r.transactionType ?? ''}</td>
						<td>{r.counterparty ?? ''}</td>
						<td class="max-w-md truncate">{r.description ?? ''}</td>
						<td
							class="text-right tabular-nums {r.amountCents < 0
								? 'text-red-700'
								: 'text-emerald-700'}">{formatCents(r.amountCents, r.currency)}</td
						>
					</tr>
				{/each}
			</tbody>
		</table>
		{#if preview.transactionCount > preview.rows.length}
			<p class="mt-2 text-xs text-slate-400">Showing the first {preview.rows.length} rows.</p>
		{/if}
	</section>
{/if}

<section class="mt-10">
	<h2 class="mb-3 text-lg font-semibold">Previous imports</h2>
	{#if data.imports.length === 0}
		<p class="text-sm text-slate-500">Nothing imported yet.</p>
	{:else}
		<table class="w-full rounded-xl bg-white text-sm">
			<thead class="text-left text-slate-500">
				<tr
					><th class="p-2">When</th><th>Bank</th><th>File</th><th class="text-right">New</th><th
						class="text-right">Known</th
					><th class="text-right">Skipped</th><th></th></tr
				>
			</thead>
			<tbody>
				{#each data.imports as i (i.id)}
					<tr class="border-t border-slate-100">
						<td class="p-2">{new Date(i.createdAt).toLocaleString('nl-BE')}</td>
						<td>{i.bank}</td>
						<td
							>{i.filename}{#if i.warnings.length}
								<span title={i.warnings.join('\n')}>⚠</span>{/if}</td
						>
						<td class="text-right">{i.insertedCount}</td>
						<td class="text-right">{i.duplicateCount}</td>
						<td class="text-right">{i.skippedCount}</td>
						<td class="text-right">
							<form
								method="POST"
								action="?/delete"
								use:enhance={resetAfter}
								onsubmit={(e) => {
									if (!confirm('Delete this import and the transactions it added?'))
										e.preventDefault();
								}}
							>
								<input type="hidden" name="id" value={i.id} />
								<button class="px-2 text-xs text-red-600 hover:underline">Delete</button>
							</form>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
</section>
