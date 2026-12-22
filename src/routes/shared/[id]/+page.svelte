<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate, formatIban } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const p = $derived(data.person);
	const today = new Date().toISOString().slice(0, 10);
	let editing = $state(false);
	const keep =
		() =>
		async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) =>
			update({ reset: false });
</script>

<svelte:head><title>{p.name} · Shared costs · Fynancer</title></svelte:head>

<a href="/shared" class="text-sm text-slate-500 hover:underline">← Shared costs</a>

<div class="mt-2 mb-6 flex flex-wrap items-start justify-between gap-4">
	<div>
		<h1 class="text-2xl font-semibold">{p.name}</h1>
		<p class="text-sm text-slate-500">
			{p.iban ? formatIban(p.iban) : 'No IBAN: repayments are found by name'}{#if p.note}{' '}· {p.note}{/if}
			· <button class="hover:underline" onclick={() => (editing = !editing)}>Edit</button>
		</p>
	</div>
	<div class="text-right">
		{#if data.balanceCents > 0}
			<p class="text-sm text-slate-500">{p.name} owes you</p>
			<p class="text-2xl font-semibold text-emerald-700 tabular-nums">
				{formatCents(data.balanceCents)}
			</p>
		{:else if data.balanceCents < 0}
			<p class="text-sm text-slate-500">You owe {p.name}</p>
			<p class="text-2xl font-semibold text-red-700 tabular-nums">
				{formatCents(-data.balanceCents)}
			</p>
		{:else}
			<p class="text-2xl font-semibold text-slate-400">Settled</p>
		{/if}
	</div>
</div>

{#if form?.error}<p class="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-700">{form.error}</p>{/if}

{#if editing}
	<div class="mb-6 rounded-xl border border-slate-200 bg-white p-4 text-sm">
		<form
			method="POST"
			action="?/edit"
			use:enhance={() =>
				async ({ result, update }) => {
					await update({ reset: false });
					if (result.type === 'success') editing = false;
				}}
			class="flex flex-wrap items-end gap-3"
		>
			<label>
				<span class="block text-xs text-slate-500">Name</span>
				<input name="name" value={p.name} required class="rounded-md border-slate-300 text-sm" />
			</label>
			<label>
				<span class="block text-xs text-slate-500">IBAN</span>
				<input name="iban" value={p.iban ?? ''} class="w-72 rounded-md border-slate-300 text-sm" />
			</label>
			<label class="grow">
				<span class="block text-xs text-slate-500">Note</span>
				<input
					name="note"
					value={p.note ?? ''}
					class="w-full rounded-md border-slate-300 text-sm"
				/>
			</label>
			<button class="rounded-md bg-slate-900 px-3 py-2 text-white">Save</button>
		</form>
		<form
			method="POST"
			action="?/delete"
			class="mt-3"
			onsubmit={(e) => {
				if (!confirm(`Delete ${p.name} and everything you shared with them?`)) e.preventDefault();
			}}
		>
			<button class="text-xs text-red-600 hover:underline">Delete {p.name}</button>
		</form>
	</div>
{/if}

{#if data.suggestions.length}
	<section class="mb-6 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-sm">
		<h2 class="mb-2 font-semibold">Looks like a repayment</h2>
		<ul class="space-y-1">
			{#each data.suggestions as s (s.id)}
				<li class="flex flex-wrap items-center gap-3">
					<a href="/transactions/{s.id}" class="hover:underline">{formatDate(s.bookingDate)}</a>
					<span class="tabular-nums {s.amountCents > 0 ? 'text-emerald-700' : 'text-red-700'}"
						>{formatCents(s.amountCents)}</span
					>
					<span class="text-slate-500">{s.counterpartyName ?? ''} · {s.accountName}</span>
					<form method="POST" action="?/settleTx" use:enhance={keep}>
						<input type="hidden" name="transactionId" value={s.id} />
						<button
							class="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-slate-50"
							>Record as repayment</button
						>
					</form>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<section class="mb-6 rounded-xl border border-slate-200 bg-white">
	<table class="w-full text-sm">
		<thead class="text-left text-xs text-slate-500">
			<tr>
				<th class="p-3">Date</th>
				<th>What</th>
				<th class="text-right">Owed</th>
				<th class="text-right">Paid back</th>
				<th class="text-right">Balance</th>
				<th></th>
			</tr>
		</thead>
		<tbody>
			{#each data.ledger as e (e.kind + e.id)}
				<tr class="border-t border-slate-100">
					<td class="p-3 whitespace-nowrap">
						{#if e.transactionId}<a href="/transactions/{e.transactionId}" class="hover:underline"
								>{formatDate(e.date)}</a
							>{:else}{formatDate(e.date)}{/if}
					</td>
					<td>
						{#if e.kind === 'cost'}
							{e.description ?? 'Shared cost'}
							<span class="block text-xs text-slate-400">
								{e.amountCents > 0
									? 'you paid'
									: `${p.name} paid`}{#if e.totalCents}{' '}{formatCents(
										e.totalCents
									)}{/if}{#if e.percent}, their share {e.percent} %{/if}{#if e.categoryName}{' '}· {e.categoryName}{/if}
							</span>
						{:else}
							{e.amountCents > 0 ? `${p.name} paid you back` : `You paid ${p.name} back`}
							<span class="block text-xs text-slate-400"
								>{e.transactionId ? 'bank transaction' : (e.description ?? 'cash')}</span
							>
						{/if}
					</td>
					<td class="text-right tabular-nums">
						{#if e.kind === 'cost'}<span
								class={e.amountCents > 0 ? 'text-emerald-700' : 'text-red-700'}
								>{e.amountCents > 0 ? '' : '−'}{formatCents(Math.abs(e.amountCents))}</span
							>{/if}
					</td>
					<td class="text-right tabular-nums">
						{#if e.kind === 'settlement'}{formatCents(Math.abs(e.amountCents))}{/if}
					</td>
					<td class="text-right font-medium tabular-nums">{formatCents(e.balanceCents)}</td>
					<td class="p-3 text-right">
						<form
							method="POST"
							action={e.kind === 'cost' ? '?/removeCost' : '?/removeSettlement'}
							use:enhance={keep}
						>
							<input type="hidden" name="id" value={e.id} />
							<button class="text-xs text-red-600 hover:underline">Remove</button>
						</form>
					</td>
				</tr>
			{:else}
				<tr>
					<td colspan="6" class="p-6 text-center text-slate-500">
						Nothing yet. Share a payment from its transaction page, or add a cost below.
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
	<p class="border-t border-slate-100 p-3 text-xs text-slate-400">
		Balance: positive = {p.name} owes you, negative = you owe {p.name}.
	</p>
</section>

<div class="grid gap-4 md:grid-cols-2">
	<form
		method="POST"
		action="?/addCost"
		use:enhance
		class="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm"
	>
		<h2 class="font-semibold">Add a cost without a bank transaction</h2>
		<div class="flex flex-wrap gap-4">
			<label class="flex items-center gap-1"
				><input type="radio" name="paidBy" value="them" checked /> {p.name} paid</label
			>
			<label class="flex items-center gap-1"
				><input type="radio" name="paidBy" value="me" /> I paid (cash)</label
			>
		</div>
		<div class="flex flex-wrap gap-3">
			<label>
				<span class="block text-xs text-slate-500">Date</span>
				<input
					type="date"
					name="date"
					value={today}
					required
					class="rounded-md border-slate-300 text-sm"
				/>
			</label>
			<label class="grow">
				<span class="block text-xs text-slate-500">What</span>
				<input
					name="description"
					placeholder="Concert tickets"
					class="w-full rounded-md border-slate-300 text-sm"
				/>
			</label>
		</div>
		<div class="flex flex-wrap gap-3">
			<label>
				<span class="block text-xs text-slate-500">Total €</span>
				<input name="total" inputmode="decimal" class="w-28 rounded-md border-slate-300 text-sm" />
			</label>
			<label>
				<span class="block text-xs text-slate-500">Amount owed €</span>
				<input
					name="share"
					inputmode="decimal"
					required
					class="w-28 rounded-md border-slate-300 text-sm"
				/>
			</label>
		</div>
		<label class="block">
			<span class="block text-xs text-slate-500">Category (for your spending)</span>
			<select name="categoryId" class="w-full rounded-md border-slate-300 text-sm">
				<option value="">Uncategorised</option>
				{#each data.categories as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
			</select>
		</label>
		<p class="text-xs text-slate-400">
			"{p.name} paid": the amount is your part, you owe it, and it counts as your spending. "I paid (cash)":
			it is their part, they owe it, and it lowers your spending.
		</p>
		<button class="rounded-md bg-slate-900 px-3 py-1.5 text-white">Add</button>
	</form>

	<form
		method="POST"
		action="?/settleCash"
		use:enhance
		class="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm"
	>
		<h2 class="font-semibold">Record a repayment in cash</h2>
		<p class="text-xs text-slate-500">
			Bank repayments: use the suggestion above, or "Record as repayment" on the transaction page.
		</p>
		<div class="flex flex-wrap gap-4">
			<label class="flex items-center gap-1"
				><input type="radio" name="direction" value="fromThem" checked={data.balanceCents >= 0} />
				{p.name} paid me</label
			>
			<label class="flex items-center gap-1"
				><input type="radio" name="direction" value="toThem" checked={data.balanceCents < 0} /> I
				paid
				{p.name}</label
			>
		</div>
		<div class="flex flex-wrap gap-3">
			<label>
				<span class="block text-xs text-slate-500">Date</span>
				<input
					type="date"
					name="date"
					value={today}
					required
					class="rounded-md border-slate-300 text-sm"
				/>
			</label>
			<label>
				<span class="block text-xs text-slate-500">Amount €</span>
				<input
					name="amount"
					inputmode="decimal"
					required
					placeholder={data.balanceCents
						? (Math.abs(data.balanceCents) / 100).toFixed(2).replace('.', ',')
						: ''}
					class="w-28 rounded-md border-slate-300 text-sm"
				/>
			</label>
		</div>
		<button class="rounded-md bg-slate-900 px-3 py-1.5 text-white">Record</button>
	</form>
</div>
