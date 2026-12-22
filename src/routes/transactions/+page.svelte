<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { formatCents, formatDate, formatIban } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let selected = $state<number[]>([]);
	const allOnPage = $derived(
		data.rows.length > 0 && data.rows.every((r) => selected.includes(r.id))
	);

	function pageHref(n: number) {
		const params = new URLSearchParams(page.url.searchParams);
		params.set('page', String(n));
		return `?${params}`;
	}
	function toggleAll() {
		selected = allOnPage ? [] : data.rows.map((r) => r.id);
	}
	const sourceLabel: Record<string, string> = {
		manual: 'set by you',
		rule: 'by rule',
		transfer: 'transfer detected',
		similarity: 'suggested',
		llm: 'AI'
	};
	const keepScroll =
		() =>
		async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			selected = [];
		};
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
			<span class="block text-slate-500">Category</span>
			<select name="category" class="max-w-56 rounded-md border-slate-300 text-sm">
				<option value="">All</option>
				<option value="none" selected={data.filter.category === 'none'}>Uncategorised</option>
				{#each data.categories as c (c.id)}
					<option value={String(c.id)} selected={data.filter.category === c.id}>{c.label}</option>
				{/each}
			</select>
		</label>
		{#if data.taxTags.length}
			<label>
				<span class="block text-slate-500">Tax tag</span>
				<select name="tax" class="max-w-48 rounded-md border-slate-300 text-sm">
					<option value="">All</option>
					{#each data.taxTags as tag (tag.id)}
						<option value={String(tag.id)} selected={data.filter.taxTagId === tag.id}
							>{tag.name}</option
						>
					{/each}
				</select>
			</label>
		{/if}
		<label>
			<span class="block text-slate-500">In / out</span>
			<select name="direction" class="rounded-md border-slate-300 text-sm">
				<option value="">Both</option>
				<option value="in" selected={data.filter.direction === 'in'}>In</option>
				<option value="out" selected={data.filter.direction === 'out'}>Out</option>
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

	<div class="mb-4 flex flex-wrap gap-6 text-sm">
		<span>{data.total} transactions</span>
		<span class="text-emerald-700">In {formatCents(data.incomeCents)}</span>
		<span class="text-red-700">Out {formatCents(data.expenseCents)}</span>
		<span>Net {formatCents(data.incomeCents + data.expenseCents)}</span>
		<span class="text-slate-400">excluding transfers between your own accounts</span>
		{#if data.uncategorised && data.filter.category !== 'none'}
			<a href="?category=none" class="text-amber-700 hover:underline"
				>{data.uncategorised} uncategorised</a
			>
		{/if}
	</div>

	{#if form && 'error' in form}
		<p class="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-700">{form.error}</p>
	{/if}

	<form
		id="bulk"
		method="POST"
		action="?/categorise"
		use:enhance={keepScroll}
		class="sticky top-0 z-10 mb-2 flex items-center gap-3 rounded-md bg-slate-50/95 py-2 text-sm {selected.length
			? ''
			: 'hidden'}"
	>
		<span>{selected.length} selected →</span>
		<select name="categoryId" class="rounded-md border-slate-300 text-sm">
			<option value="">Category…</option>
			<option value="auto">Automatic (rules / transfers)</option>
			{#each data.categories as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
		</select>
		<button class="rounded-md bg-slate-900 px-3 py-1.5 text-white">Apply</button>
		<span class="text-slate-300">|</span>
		<select name="taxTagId" class="max-w-48 rounded-md border-slate-300 text-sm">
			<option value="">Tax tag…</option>
			{#each data.taxTags as tag (tag.id)}<option value={tag.id}>{tag.name}</option>{/each}
		</select>
		<button formaction="?/tag" class="rounded-md border border-slate-300 bg-white px-3 py-1.5"
			>Tag</button
		>
		<button type="button" onclick={() => (selected = [])} class="text-slate-500 hover:underline"
			>Clear</button
		>
	</form>

	<table class="w-full rounded-xl bg-white text-sm">
		<thead class="text-left text-slate-500">
			<tr>
				<th class="w-8 p-2"
					><input
						type="checkbox"
						checked={allOnPage}
						onchange={toggleAll}
						class="rounded border-slate-300"
					/></th
				>
				<th class="p-2">Date</th><th>Account</th><th>Counterparty / description</th><th>Category</th
				>
				<th class="p-2 text-right">Amount</th>
			</tr>
		</thead>
		<tbody>
			{#each data.rows as t (t.id)}
				{@const isTransfer = t.categories.some((c) => c.kind === 'transfer')}
				<tr
					class="border-t border-slate-100 align-top {t.status === 'rejected'
						? 'text-slate-400'
						: ''}"
				>
					<td class="p-2">
						{#if t.status === 'booked'}
							<input
								type="checkbox"
								form="bulk"
								name="ids"
								value={t.id}
								bind:group={selected}
								class="rounded border-slate-300"
							/>
						{/if}
					</td>
					<td class="p-2 whitespace-nowrap"
						><a href="/transactions/{t.id}" class="hover:underline">{formatDate(t.bookingDate)}</a
						></td
					>
					<td class="whitespace-nowrap">{t.accountName}</td>
					<td class="max-w-md py-2">
						<a href="/transactions/{t.id}" class="hover:underline">
							{t.counterpartyName ?? formatIban(t.counterpartyIban) ?? ''}
							{#if t.transactionType}<span class="text-slate-400">{t.transactionType}</span>{/if}
						</a>
						{#if t.documents}<span
								class="ml-1 text-xs text-slate-500"
								title="{t.documents} {t.documents === 1 ? 'document' : 'documents'}"
								>📎{t.documents > 1 ? t.documents : ''}</span
							>{/if}
						{#if t.description}<span class="line-clamp-2 text-xs text-slate-500"
								>{t.description}</span
							>{/if}
						{#if t.status === 'rejected'}
							<span class="text-xs font-medium text-amber-700"
								>Refused{t.statusReason ? `: ${t.statusReason}` : ''}</span
							>
						{/if}
					</td>
					<td class="py-2">
						{#if t.status === 'booked'}
							{#if t.categories.length > 1}
								<a href="/transactions/{t.id}" class="text-xs hover:underline">
									Split: {t.categories.map((c) => c.label).join(', ')}
								</a>
							{:else}
								<form method="POST" action="?/categorise" use:enhance={keepScroll}>
									<input type="hidden" name="ids" value={t.id} />
									<select
										name="categoryId"
										class="max-w-56 rounded-md border-slate-200 py-1 text-xs {t.categories.length
											? isTransfer
												? 'text-sky-700'
												: ''
											: 'text-amber-700'}"
										onchange={(e) => e.currentTarget.form?.requestSubmit()}
									>
										<option value="auto" selected={!t.categories.length}>
											{t.categories.length ? 'Automatic' : '— uncategorised —'}
										</option>
										{#each data.categories as c (c.id)}
											<option value={c.id} selected={t.categories[0]?.id === c.id}>{c.label}</option
											>
										{/each}
									</select>
								</form>
								{#if t.categories[0]}<span class="text-[11px] text-slate-400"
										>{sourceLabel[t.categories[0].source]}</span
									>{/if}
							{/if}
							{#each t.taxTags as tag (tag.id)}
								<a
									href="?tax={tag.id}"
									class="mt-1 mr-1 inline-block rounded bg-violet-50 px-1.5 py-0.5 text-[11px] text-violet-800 ring-1 ring-violet-200"
									>Tax: {tag.name}</a
								>
							{/each}
						{/if}
					</td>
					<td
						class="p-2 text-right whitespace-nowrap tabular-nums {t.status === 'rejected'
							? 'line-through'
							: isTransfer
								? 'text-slate-400'
								: t.amountCents < 0
									? 'text-red-700'
									: 'text-emerald-700'}"
					>
						{formatCents(t.amountCents, t.currency)}
						{#if t.myAmountCents !== t.amountCents && t.status === 'booked'}
							<span
								class="block text-[11px] text-violet-700"
								title="Shared costs: what counts for you"
								>your part {formatCents(t.myAmountCents, t.currency)}</span
							>
						{/if}
						{#if t.balanceAfterCents !== null}
							<span class="block text-[11px] text-slate-400"
								>{formatCents(t.balanceAfterCents, t.currency)}</span
							>
						{/if}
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
