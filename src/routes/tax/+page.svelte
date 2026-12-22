<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate, formatIban } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const used = $derived(data.tags.filter((t) => t.summary.count > 0));
	const unused = $derived(data.tags.filter((t) => t.summary.count === 0));
	const totalReduction = $derived(
		used.reduce((s, t) => s + (t.summary.reductionCents ?? 0), 0) +
			data.pension.reduce((s, p) => s + (p.expectedTaxReductionCents ?? 0), 0)
	);
	const euros = (c: number | null) =>
		c === null ? '' : (c / 100).toLocaleString('nl-BE', { maximumFractionDigits: 2 });
	let editing = $state<number | 'new' | null>(null);
</script>

<svelte:head><title>Tax {data.year} · Fynancer</title></svelte:head>

<div class="mb-2 flex flex-wrap items-center justify-between gap-3">
	<h1 class="text-2xl font-semibold">Tax return · income {data.year}</h1>
	<div class="flex items-center gap-3 text-sm">
		<form method="GET">
			<select
				name="year"
				class="rounded-md border-slate-300 text-sm"
				onchange={(e) => e.currentTarget.form?.requestSubmit()}
			>
				{#each data.years as y (y)}<option value={y} selected={y === data.year}>{y}</option>{/each}
			</select>
		</form>
		<a
			href="/tax/export?year={data.year}"
			class="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50"
			>Download CSV</a
		>
	</div>
</div>
<p class="mb-6 text-sm text-slate-500">
	What you tagged in {data.year}, per code of the tax return ({data.year + 1}). The estimated
	reduction uses the rate on each tag; the certificates (attesten) and the pre-filled amounts in
	Tax-on-web are what count. Tag transactions on the transaction page, in bulk on the
	<a href="/transactions" class="underline">transactions</a> page, or with a
	<a href="/rules" class="underline">rule</a>.
</p>

<div class="mb-6 grid gap-4 sm:grid-cols-3">
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-sm text-slate-500">Estimated tax reduction</p>
		<p class="text-2xl font-semibold tabular-nums">{formatCents(totalReduction)}</p>
		<p class="text-xs text-slate-400">tags with a rate, plus pension savings</p>
	</div>
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-sm text-slate-500">Tagged transactions</p>
		<p class="text-2xl font-semibold tabular-nums">
			{used.reduce((s, t) => s + t.summary.count, 0)}
		</p>
		<p class="text-xs text-slate-400">over {used.length} {used.length === 1 ? 'tag' : 'tags'}</p>
	</div>
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-sm text-slate-500">Pension savings</p>
		<p class="text-2xl font-semibold tabular-nums">
			{formatCents(data.pension.reduce((s, p) => s + p.paidCents, 0))}
		</p>
		<p class="text-xs text-slate-400">
			{data.pension.length ? 'code 1361, from your pension account' : 'no pension account yet'}
		</p>
	</div>
</div>

<div class="space-y-4">
	{#each data.pension as p (p.accountId)}
		<section class="rounded-xl border border-slate-200 bg-white p-5">
			<div class="flex flex-wrap items-baseline justify-between gap-2">
				<h2 class="font-semibold">
					Pension savings · {p.name}
					<span class="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-normal text-slate-600"
						>code 1361</span
					>
				</h2>
				<a href="/envelopes" class="text-xs text-slate-500 hover:underline">envelopes →</a>
			</div>
			<dl class="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
				<div>
					<dt class="text-slate-500">Paid</dt>
					<dd class="tabular-nums">{formatCents(p.paidCents)} · {p.payments}×</dd>
				</div>
				<div>
					<dt class="text-slate-500">Maximum</dt>
					<dd class="tabular-nums">{formatCents(p.capCents)}</dd>
				</div>
				<div>
					<dt class="text-slate-500">Rate</dt>
					<dd>{p.taxRatePct === null ? '–' : `${p.taxRatePct} %`}</dd>
				</div>
				<div>
					<dt class="text-slate-500">Estimated reduction</dt>
					<dd class="font-medium tabular-nums">{formatCents(p.expectedTaxReductionCents)}</dd>
				</div>
			</dl>
		</section>
	{/each}

	{#each used as t (t.id)}
		{@const s = t.summary}
		<section class="rounded-xl border border-slate-200 bg-white p-5">
			<div class="flex flex-wrap items-baseline justify-between gap-2">
				<h2 class="font-semibold">
					{t.name}
					{#if t.taxCode}<span
							class="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-normal text-slate-600"
							>code {t.taxCode}</span
						>{/if}
				</h2>
				<a href="/transactions?tax={t.id}" class="text-xs text-slate-500 hover:underline"
					>all transactions →</a
				>
			</div>
			{#if t.description}<p class="mt-1 text-xs text-slate-500">{t.description}</p>{/if}
			<dl class="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
				<div>
					<dt class="text-slate-500">Tagged</dt>
					<dd class="tabular-nums">{formatCents(s.paidCents)} · {s.count}×</dd>
				</div>
				<div>
					<dt class="text-slate-500">Counts</dt>
					<dd class="tabular-nums">{formatCents(s.eligibleCents)}</dd>
				</div>
				<div>
					<dt class="text-slate-500">Rate</dt>
					<dd>{t.ratePct === null ? 'no estimate' : `${t.ratePct} %`}</dd>
				</div>
				<div>
					<dt class="text-slate-500">Estimated reduction</dt>
					<dd class="font-medium tabular-nums">
						{s.reductionCents === null ? '–' : formatCents(s.reductionCents)}
					</dd>
				</div>
			</dl>
			{#if s.belowMinimumCents > 0 || s.aboveCapCents > 0}
				<p class="mt-2 text-xs text-amber-800">
					{#if s.belowMinimumCents > 0}{formatCents(s.belowMinimumCents)} doesn't count: those counterparties
						got less than {formatCents(t.minPerCounterpartyCents)} this year.{/if}
					{#if s.aboveCapCents > 0}{formatCents(s.aboveCapCents)} is above the yearly maximum of {formatCents(
							t.yearlyCapCents
						)}.{/if}
				</p>
			{/if}
			<table class="mt-3 w-full text-sm">
				<thead class="text-left text-xs text-slate-500">
					<tr><th class="py-1">Counterparty</th><th></th><th class="text-right">Total</th></tr>
				</thead>
				<tbody>
					{#each s.counterparties as c (c.key)}
						<tr class="border-t border-slate-100 align-top {c.qualifies ? '' : 'text-slate-400'}">
							<td class="py-1.5">
								<details>
									<summary class="cursor-pointer">
										{c.label === c.iban ? formatIban(c.iban) : c.label}
										{#if c.iban && c.label !== c.iban}<span class="text-xs text-slate-400"
												>{formatIban(c.iban)}</span
											>{/if}
									</summary>
									<ul class="mt-1 mb-1 ml-4 space-y-0.5 text-xs text-slate-600">
										{#each c.rows as r (r.transactionId)}
											<li class="flex gap-3">
												<a href="/transactions/{r.transactionId}" class="hover:underline"
													>{formatDate(r.bookingDate)}</a
												>
												<span class="tabular-nums">{formatCents(r.amountCents)}</span>
												<span class="truncate text-slate-400"
													>{r.accountName}{r.source === 'rule' ? ' · by rule' : ''}</span
												>
											</li>
										{/each}
									</ul>
								</details>
							</td>
							<td class="py-1.5 text-xs">
								{#if !c.qualifies}below minimum{/if}
							</td>
							<td class="py-1.5 text-right tabular-nums">{formatCents(c.totalCents)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</section>
	{/each}

	{#if used.length === 0 && data.pension.length === 0}
		<div class="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
			Nothing tagged in {data.year} yet. Open a gift or a childcare payment and add a tax tag, or create
			a rule (e.g. "IBAN of the charity → Gifts").
		</div>
	{/if}
</div>

<section class="mt-8 rounded-xl border border-slate-200 bg-white p-5 text-sm">
	<h2 class="font-semibold">Certificates (attesten) for {data.year}</h2>
	<p class="mb-3 text-xs text-slate-500">
		Keep the certificates of the institutions, the childcare and your pension savings fund (281.60)
		here, next to what you tagged. Receipts and invoices of single payments go on the transaction or
		the <a href="/documents" class="underline">documents</a> page.
	</p>
	{#if data.certificates.length}
		<ul class="mb-3 divide-y divide-slate-100">
			{#each data.certificates as c (c.id)}
				<li class="flex items-center justify-between gap-3 py-1.5">
					<span>
						<a href="/documents/{c.id}/file" target="_blank" rel="noopener" class="hover:underline"
							>{c.filename}</a
						>
						<span class="text-xs text-slate-400">
							· {data.tags.find((t) => t.id === c.taxTagId)?.name ??
								'Other / pension savings'}{c.note ? ` · ${c.note}` : ''}
						</span>
					</span>
					<form
						method="POST"
						action="?/deleteCertificate"
						use:enhance
						onsubmit={(e) => {
							if (!confirm(`Delete ${c.filename}?`)) e.preventDefault();
						}}
					>
						<input type="hidden" name="id" value={c.id} />
						<button class="text-xs text-red-600 hover:underline">Delete</button>
					</form>
				</li>
			{/each}
		</ul>
	{/if}
	<form
		method="POST"
		action="?/uploadCertificate"
		enctype="multipart/form-data"
		use:enhance
		class="flex flex-wrap items-end gap-2"
	>
		<input type="hidden" name="year" value={data.year} />
		<input
			type="file"
			name="file"
			multiple
			required
			accept="application/pdf,image/*"
			class="text-xs"
		/>
		<select name="taxTagId" class="rounded-md border-slate-300 py-1 text-xs">
			{#each data.tags as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
			<option value="">Other / pension savings</option>
		</select>
		<input
			name="note"
			placeholder="Note (e.g. institution)"
			class="w-48 rounded-md border-slate-300 py-1 text-xs"
		/>
		<button class="rounded-md border border-slate-300 px-3 py-1 hover:bg-slate-50">Upload</button>
		{#if form && 'certError' in form}<span class="text-xs text-red-700">{form.certError}</span>{/if}
	</form>
</section>

<section class="mt-8 rounded-xl border border-slate-200 bg-white p-5">
	<div class="mb-3 flex items-baseline justify-between">
		<h2 class="font-semibold">Tags</h2>
		<button
			class="text-sm text-slate-600 hover:underline"
			onclick={() => (editing = editing === 'new' ? null : 'new')}>+ Add your own tag</button
		>
	</div>
	<p class="mb-3 text-xs text-slate-500">
		Rates, minimums and maximums change over the years: edit them here when they do. Values are for
		income year 2026, checked 22 December 2026. Unused: {unused.length
			? unused.map((t) => t.name).join(', ')
			: 'none'}.
	</p>
	{#if form?.tagError}<p class="mb-3 rounded-md bg-red-50 p-2 text-sm text-red-700">
			{form.tagError}
		</p>{/if}
	<ul class="divide-y divide-slate-100 text-sm">
		{#each [...data.tags.map( (t) => ({ ...t, isNew: false }) ), ...(editing === 'new' ? [{ id: 0, systemKey: null, name: '', description: '', ratePct: null, minPerCounterpartyCents: null, yearlyCapCents: null, taxCode: '', transactions: 0, rules: 0, isNew: true }] : [])] as t (t.id)}
			<li class="py-2">
				{#if editing === t.id || t.isNew}
					<form
						method="POST"
						action="?/saveTag"
						use:enhance={() =>
							async ({ result, update }) => {
								await update({ reset: false });
								if (result.type === 'success') editing = null;
							}}
						class="grid gap-2 sm:grid-cols-6"
					>
						<input type="hidden" name="id" value={t.isNew ? '' : t.id} />
						<label class="sm:col-span-2">
							<span class="block text-xs text-slate-500">Name</span>
							<input
								name="name"
								value={t.name}
								required
								class="w-full rounded-md border-slate-300 text-sm"
							/>
						</label>
						<label>
							<span class="block text-xs text-slate-500">Code</span>
							<input
								name="taxCode"
								value={t.taxCode ?? ''}
								class="w-full rounded-md border-slate-300 text-sm"
							/>
						</label>
						<label>
							<span class="block text-xs text-slate-500">Reduction %</span>
							<input
								name="ratePct"
								inputmode="numeric"
								value={t.ratePct ?? ''}
								class="w-full rounded-md border-slate-300 text-sm"
							/>
						</label>
						<label>
							<span class="block text-xs text-slate-500">Min. per counterparty €</span>
							<input
								name="minPerCounterparty"
								inputmode="decimal"
								value={euros(t.minPerCounterpartyCents)}
								class="w-full rounded-md border-slate-300 text-sm"
							/>
						</label>
						<label>
							<span class="block text-xs text-slate-500">Max. per year €</span>
							<input
								name="yearlyCap"
								inputmode="decimal"
								value={euros(t.yearlyCapCents)}
								class="w-full rounded-md border-slate-300 text-sm"
							/>
						</label>
						<label class="sm:col-span-6">
							<span class="block text-xs text-slate-500">Note</span>
							<textarea
								name="description"
								rows="2"
								class="w-full rounded-md border-slate-300 text-sm">{t.description ?? ''}</textarea
							>
						</label>
						<div class="flex gap-3 sm:col-span-6">
							<button class="rounded-md bg-slate-900 px-3 py-1.5 text-white">Save</button>
							<button
								type="button"
								class="text-slate-500 hover:underline"
								onclick={() => (editing = null)}>Cancel</button
							>
						</div>
					</form>
				{:else}
					<div class="flex items-start justify-between gap-3">
						<div>
							<span class="font-medium">{t.name}</span>
							<span class="text-xs text-slate-500">
								{[
									t.taxCode ? `code ${t.taxCode}` : null,
									t.ratePct !== null ? `${t.ratePct} %` : 'no rate',
									t.minPerCounterpartyCents
										? `min. ${formatCents(t.minPerCounterpartyCents)} per counterparty`
										: null,
									t.yearlyCapCents ? `max. ${formatCents(t.yearlyCapCents)}` : null,
									`${t.transactions} tagged`,
									t.rules ? `${t.rules} ${t.rules === 1 ? 'rule' : 'rules'}` : null
								]
									.filter(Boolean)
									.join(' · ')}
							</span>
						</div>
						<div class="flex shrink-0 gap-3 text-xs">
							<button class="text-slate-600 hover:underline" onclick={() => (editing = t.id)}
								>Edit</button
							>
							{#if !t.systemKey}
								<form
									method="POST"
									action="?/deleteTag"
									use:enhance
									onsubmit={(e) => {
										if (
											!confirm(
												`Delete tag "${t.name}"? It is removed from ${t.transactions} transactions.`
											)
										)
											e.preventDefault();
									}}
								>
									<input type="hidden" name="id" value={t.id} />
									<button class="text-red-600 hover:underline">Delete</button>
								</form>
							{/if}
						</div>
					</div>
				{/if}
			</li>
		{/each}
	</ul>
</section>
