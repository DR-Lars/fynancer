<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate, formatIban } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let adding = $state(false);
</script>

<svelte:head><title>Accounts · Fynancer</title></svelte:head>

<div class="mb-6 flex items-center justify-between">
	<h1 class="text-2xl font-semibold">Accounts</h1>
	<button
		onclick={() => (adding = !adding)}
		class="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50"
	>
		+ Add account
	</button>
</div>

<p class="mb-4 text-sm text-slate-500">
	Your accounts are your envelopes: give each one a <em>role</em>. Business accounts are kept out of
	your personal income, spending, savings rate and net worth. Money moving between accounts marked
	<em>my own account</em> is a transfer and doesn't count as income or spending (except between a personal
	and a business account). Fill in the IBAN of accounts whose export doesn't contain it (Keytrade), and
	add accounts you don't import (e.g. a savings account) so transfers to them are recognised.
</p>

{#if form && 'error' in form}
	<p class="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-700">{form.error}</p>
{/if}

{#if adding}
	<form
		method="POST"
		action="?/create"
		use:enhance={() =>
			async ({ result, update }) => {
				await update();
				if (result.type === 'success') adding = false;
			}}
		class="mb-6 flex flex-wrap items-end gap-4 rounded-xl border border-slate-300 bg-white p-4 text-sm"
	>
		<label class="grow">
			<span class="block text-slate-500">Name</span>
			<input name="name" required class="w-full rounded-md border-slate-300 text-sm" />
		</label>
		<label>
			<span class="block text-slate-500">Bank</span>
			<input name="bank" placeholder="e.g. Argenta" class="rounded-md border-slate-300 text-sm" />
		</label>
		<label>
			<span class="block text-slate-500">IBAN</span>
			<input name="iban" placeholder="BE.." class="rounded-md border-slate-300 text-sm" />
		</label>
		<label>
			<span class="block text-slate-500">Type</span>
			<select name="type" class="rounded-md border-slate-300 text-sm">
				{#each data.types as t (t)}<option value={t}>{t}</option>{/each}
			</select>
		</label>
		<label>
			<span class="block text-slate-500">Role</span>
			<select name="role" class="rounded-md border-slate-300 text-sm">
				{#each data.roles as r (r.value)}<option value={r.value} selected={r.value === 'other'}
						>{r.label}</option
					>{/each}
			</select>
		</label>
		<button class="rounded-md bg-slate-900 px-3 py-2 text-white">Add</button>
	</form>
{/if}

{#if data.accounts.length === 0}
	<p class="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
		Accounts are created automatically when you <a href="/import" class="underline">import</a> a bank
		export.
	</p>
{:else}
	<div class="space-y-3">
		{#each data.accounts as a (a.id)}
			<form
				method="POST"
				action="?/update"
				use:enhance={() =>
					({ update }) =>
						update({ reset: false })}
				class="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-4 text-sm"
			>
				<input type="hidden" name="id" value={a.id} />
				<label class="min-w-56 grow">
					<span class="block text-slate-500">{a.bankName}</span>
					<input name="name" value={a.name} class="w-full rounded-md border-slate-300 text-sm" />
				</label>
				<label>
					<span class="block text-slate-500">IBAN</span>
					<input
						name="iban"
						value={formatIban(a.iban)}
						placeholder="unknown"
						class="w-56 rounded-md border-slate-300 text-sm"
					/>
				</label>
				<label>
					<span class="block text-slate-500">Type</span>
					<select name="type" class="rounded-md border-slate-300 text-sm">
						{#each data.types as t (t)}
							<option value={t} selected={a.type === t}>{t}</option>
						{/each}
					</select>
				</label>
				<label>
					<span class="block text-slate-500">Role</span>
					<select name="role" class="rounded-md border-slate-300 text-sm">
						{#each data.roles as r (r.value)}
							<option value={r.value} selected={a.role === r.value}>{r.label}</option>
						{/each}
					</select>
				</label>
				{#if a.type === 'pension'}
					<label>
						<span class="block text-slate-500">Tax maximum / year (€)</span>
						<input
							name="cap"
							inputmode="decimal"
							value={a.yearlyCapCents !== null
								? (a.yearlyCapCents / 100).toFixed(2).replace('.', ',')
								: ''}
							placeholder="1050,00"
							class="w-28 rounded-md border-slate-300 text-right text-sm"
						/>
					</label>
					<label>
						<span class="block text-slate-500">Tax reduction (%)</span>
						<input
							name="rate"
							inputmode="numeric"
							value={a.taxRatePct ?? ''}
							placeholder="30"
							class="w-20 rounded-md border-slate-300 text-right text-sm"
						/>
					</label>
				{/if}
				{#if a.role === 'short_term' || a.role === 'long_term'}
					<label>
						<span class="block text-slate-500">Monthly target (€)</span>
						<input
							name="target"
							inputmode="decimal"
							value={a.monthlyTargetCents !== null
								? (a.monthlyTargetCents / 100).toFixed(2).replace('.', ',')
								: ''}
							placeholder={a.suggestedTargetCents
								? (a.suggestedTargetCents / 100).toFixed(2).replace('.', ',')
								: 'e.g. 250'}
							class="w-28 rounded-md border-slate-300 text-right text-sm"
						/>
						{#if a.suggestedTargetCents && a.monthlyTargetCents === null}
							<span class="block text-[11px] text-slate-400"
								>you move ~{formatCents(a.suggestedTargetCents)}/mo</span
							>
						{/if}
					</label>
				{/if}
				<label class="flex items-center gap-2 pb-2">
					<input type="checkbox" name="isOwn" checked={a.isOwn} class="rounded border-slate-300" />
					<span>My own account</span>
				</label>
				<div class="min-w-40 pb-2 text-slate-600">
					{a.transactionCount} transactions
					{#if a.firstDate}<span class="block text-xs text-slate-400"
							>{formatDate(a.firstDate)} – {formatDate(a.lastDate)}</span
						>{/if}
				</div>
				<div class="min-w-28 pb-2 text-right tabular-nums">
					{#if a.balanceCents !== null}
						{formatCents(a.balanceCents, a.currency)}
						<span class="block text-xs text-slate-400"
							>{a.balanceEstimated ? 'invested, ' : ''}on {formatDate(a.balanceDate)}</span
						>
					{:else}
						<span class="text-xs text-slate-400">balance unknown</span>
					{/if}
				</div>
				<button class="rounded-md border border-slate-300 px-3 py-2 hover:bg-slate-50">Save</button>
				{#if form && 'saved' in form && form.saved === a.id}<span class="pb-2 text-emerald-700"
						>Saved</span
					>{/if}
			</form>
			{#if a.type !== 'investment'}
				<form
					method="POST"
					action="?/balance"
					use:enhance
					class="-mt-2 ml-4 flex flex-wrap items-center gap-2 rounded-b-xl border border-t-0 border-slate-200 bg-slate-50 px-4 py-2 text-xs"
				>
					<input type="hidden" name="id" value={a.id} />
					<span class="text-slate-500">Known balance:</span>
					<input
						type="date"
						name="date"
						value={data.today}
						class="rounded-md border-slate-300 py-1 text-xs"
					/>
					<input
						name="amount"
						inputmode="decimal"
						placeholder="1234,56"
						class="w-28 rounded-md border-slate-300 py-1 text-right text-xs"
					/>
					<button class="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100"
						>Set</button
					>
					<span class="text-slate-400"
						>Used to calculate the balance history{a.bank === 'kbc'
							? ' (not needed for KBC, its export has balances)'
							: ''}.</span
					>
					{#if form && 'balanceSaved' in form && form.balanceSaved === a.id}<span
							class="text-emerald-700">Saved</span
						>{/if}
				</form>
			{/if}
		{/each}
	</div>
{/if}
