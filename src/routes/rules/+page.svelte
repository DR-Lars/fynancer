<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate, formatIban } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const c = $derived(data.editing?.conditions ?? data.prefill ?? {});
	const cents = (v: number | undefined) => (v === undefined ? '' : (v / 100).toFixed(2));
	const accountName = (id: number) => data.accounts.find((a) => a.id === id)?.name ?? `#${id}`;

	function describe(cond: typeof c): string[] {
		const out: string[] = [];
		if (cond.direction) out.push(cond.direction === 'in' ? 'money in' : 'money out');
		if (cond.accountId) out.push(`account ${accountName(cond.accountId)}`);
		if (cond.counterpartyIban) out.push(`IBAN ${formatIban(cond.counterpartyIban)}`);
		if (cond.textContains) out.push(`text contains "${cond.textContains}"`);
		if (cond.transactionType) out.push(`type ${cond.transactionType}`);
		if (cond.structuredReference) out.push(`reference ${cond.structuredReference}`);
		if (cond.minAmountCents !== undefined) out.push(`≥ ${formatCents(cond.minAmountCents)}`);
		if (cond.maxAmountCents !== undefined) out.push(`≤ ${formatCents(cond.maxAmountCents)}`);
		return out;
	}
</script>

<svelte:head><title>Rules · Fynancer</title></svelte:head>

<div class="mb-2 flex items-center justify-between">
	<h1 class="text-2xl font-semibold">Rules</h1>
	{#if !data.showForm}
		<a href="?new" class="rounded-md bg-slate-900 px-3 py-2 text-sm text-white">+ New rule</a>
	{/if}
</div>
<p class="mb-6 text-sm text-slate-500">
	Rules categorise transactions automatically, after transfers are recognised, and can add a tax tag
	for the tax return. The first matching rule (lowest priority number) wins, per category and per
	tax tag. What you set by hand is never changed by a rule.
</p>

{#if form && 'error' in form}
	<p class="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-700">{form.error}</p>
{/if}

{#if data.showForm}
	<form
		method="POST"
		action="?/save"
		use:enhance={() =>
			({ update }) =>
				update({ reset: false })}
		class="mb-8 space-y-4 rounded-xl border border-slate-300 bg-white p-6 text-sm"
	>
		<input type="hidden" name="id" value={data.editing?.id ?? ''} />
		<div class="flex flex-wrap gap-4">
			<label class="grow">
				<span class="block text-slate-500">Name</span>
				<input
					name="name"
					required
					value={data.editing?.name ?? data.prefillName}
					class="w-full rounded-md border-slate-300 text-sm"
				/>
			</label>
			<label>
				<span class="block text-slate-500">Category</span>
				<select name="categoryId" class="rounded-md border-slate-300 text-sm">
					<option value="">— none —</option>
					{#each data.categories as cat (cat.id)}
						<option value={cat.id} selected={data.editing?.categoryId === cat.id}
							>{cat.label}</option
						>
					{/each}
				</select>
			</label>
			<label>
				<span class="block text-slate-500">Tax tag</span>
				<select name="taxTagId" class="rounded-md border-slate-300 text-sm">
					<option value="">— none —</option>
					{#each data.taxTags as tag (tag.id)}
						<option
							value={tag.id}
							selected={data.editing
								? data.editing.taxTagId === tag.id
								: data.prefillTaxTagId === tag.id}>{tag.name}</option
						>
					{/each}
				</select>
			</label>
			<label>
				<span class="block text-slate-500">Priority</span>
				<input
					name="priority"
					type="number"
					value={data.editing?.priority ?? 100}
					class="w-24 rounded-md border-slate-300 text-sm"
				/>
			</label>
			<label class="flex items-center gap-2 pt-5">
				<input
					type="checkbox"
					name="enabled"
					checked={data.editing?.enabled ?? true}
					class="rounded border-slate-300"
				/> Enabled
			</label>
		</div>

		<fieldset class="rounded-md border border-slate-200 p-4">
			<legend class="px-1 text-slate-500">Matches when all filled-in conditions are true</legend>
			<div class="grid gap-4 md:grid-cols-3">
				<label>
					<span class="block text-slate-500">Text contains (description or name)</span>
					<input
						name="textContains"
						value={c.textContains ?? ''}
						class="w-full rounded-md border-slate-300 text-sm"
					/>
				</label>
				<label>
					<span class="block text-slate-500">Counterparty IBAN</span>
					<input
						name="counterpartyIban"
						value={formatIban(c.counterpartyIban)}
						class="w-full rounded-md border-slate-300 text-sm"
					/>
				</label>
				<label>
					<span class="block text-slate-500">Transaction type (e.g. Domiciliëring)</span>
					<input
						name="transactionType"
						value={c.transactionType ?? ''}
						class="w-full rounded-md border-slate-300 text-sm"
					/>
				</label>
				<label>
					<span class="block text-slate-500">Direction</span>
					<select name="direction" class="w-full rounded-md border-slate-300 text-sm">
						<option value="">Both</option>
						<option value="out" selected={c.direction === 'out'}>Money out</option>
						<option value="in" selected={c.direction === 'in'}>Money in</option>
					</select>
				</label>
				<label>
					<span class="block text-slate-500">Account</span>
					<select name="accountId" class="w-full rounded-md border-slate-300 text-sm">
						<option value="">Any</option>
						{#each data.accounts as a (a.id)}
							<option value={a.id} selected={c.accountId === a.id}>{a.name}</option>
						{/each}
					</select>
				</label>
				<label>
					<span class="block text-slate-500">Structured reference</span>
					<input
						name="structuredReference"
						value={c.structuredReference ?? ''}
						class="w-full rounded-md border-slate-300 text-sm"
					/>
				</label>
				<label>
					<span class="block text-slate-500">Amount from (€)</span>
					<input
						name="minAmount"
						inputmode="decimal"
						value={cents(c.minAmountCents)}
						class="w-full rounded-md border-slate-300 text-sm"
					/>
				</label>
				<label>
					<span class="block text-slate-500">Amount to (€)</span>
					<input
						name="maxAmount"
						inputmode="decimal"
						value={cents(c.maxAmountCents)}
						class="w-full rounded-md border-slate-300 text-sm"
					/>
				</label>
			</div>
		</fieldset>

		<div class="flex gap-3">
			<button
				formaction="?/preview"
				class="rounded-md border border-slate-300 px-4 py-2 hover:bg-slate-50"
			>
				Test
			</button>
			<button class="rounded-md bg-slate-900 px-4 py-2 text-white">Save and apply</button>
			<a href="/rules" class="px-2 py-2 text-slate-500 hover:underline">Cancel</a>
		</div>

		{#if form && 'preview' in form && form.preview}
			<div class="rounded-md bg-slate-50 p-4">
				<p class="mb-2 font-medium">Matches {form.preview.count} transactions</p>
				{#each form.preview.sample as t (t.id)}
					<p class="flex gap-4 text-slate-600">
						<span class="w-24">{formatDate(t.bookingDate)}</span>
						<span class="grow truncate"
							>{t.counterpartyName ?? formatIban(t.counterpartyIban)} {t.description ?? ''}</span
						>
						<span class="tabular-nums">{formatCents(t.amountCents)}</span>
					</p>
				{/each}
			</div>
		{/if}
	</form>
{/if}

{#if data.rules.length === 0}
	<p class="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
		No rules yet. The quickest way: open a transaction and choose <em>Create rule</em>.
	</p>
{:else}
	<table class="w-full rounded-xl bg-white text-sm">
		<thead class="text-left text-slate-500">
			<tr><th class="p-2">#</th><th>Name</th><th>When</th><th>Sets</th><th></th></tr>
		</thead>
		<tbody>
			{#each data.rules as r (r.id)}
				<tr class="border-t border-slate-100 {r.enabled ? '' : 'text-slate-400'}">
					<td class="p-2 text-slate-400">{r.priority}</td>
					<td
						>{r.name}{#if !r.enabled}
							(disabled){/if}</td
					>
					<td class="text-slate-600">{describe(r.conditions).join(' · ')}</td>
					<td>
						{r.categoryName ?? ''}
						{#if r.taxTagName}<span
								class="ml-1 rounded bg-violet-50 px-1.5 py-0.5 text-xs text-violet-800 ring-1 ring-violet-200"
								>Tax: {r.taxTagName}</span
							>{/if}
					</td>
					<td class="p-2 text-right whitespace-nowrap">
						<a href="?edit={r.id}" class="text-xs hover:underline">Edit</a>
						<form
							method="POST"
							action="?/delete"
							use:enhance
							class="ml-2 inline"
							onsubmit={(e) => {
								if (!confirm(`Delete rule "${r.name}"?`)) e.preventDefault();
							}}
						>
							<input type="hidden" name="id" value={r.id} />
							<button class="text-xs text-red-600 hover:underline">Delete</button>
						</form>
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
{/if}
