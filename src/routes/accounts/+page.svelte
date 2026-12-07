<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate, formatIban } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head><title>Accounts · Fynancer</title></svelte:head>

<h1 class="mb-6 text-2xl font-semibold">Accounts</h1>

{#if form && 'error' in form}
	<p class="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-700">{form.error}</p>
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
				use:enhance
				class="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-4 text-sm"
			>
				<input type="hidden" name="id" value={a.id} />
				<label class="grow">
					<span class="block text-slate-500"
						>{a.bankName} {a.iban ? `· ${formatIban(a.iban)}` : ''}</span
					>
					<input name="name" value={a.name} class="w-full rounded-md border-slate-300 text-sm" />
				</label>
				<label>
					<span class="block text-slate-500">Type</span>
					<select name="type" class="rounded-md border-slate-300 text-sm">
						{#each data.types as t (t)}
							<option value={t} selected={a.type === t}>{t}</option>
						{/each}
					</select>
				</label>
				<label class="flex items-center gap-2 pb-2">
					<input type="checkbox" name="isOwn" checked={a.isOwn} class="rounded border-slate-300" />
					<span>My own account</span>
				</label>
				<div class="min-w-48 pb-2 text-slate-600">
					{a.transactionCount} transactions
					{#if a.firstDate}<span class="block text-xs text-slate-400"
							>{formatDate(a.firstDate)} – {formatDate(a.lastDate)}</span
						>{/if}
				</div>
				<div class="min-w-32 pb-2 text-right tabular-nums">
					{#if a.balanceCents !== null}
						{formatCents(a.balanceCents, a.currency)}
						<span class="block text-xs text-slate-400">on {formatDate(a.balanceDate)}</span>
					{:else}
						<span class="text-xs text-slate-400">no balance yet</span>
					{/if}
				</div>
				<button class="rounded-md border border-slate-300 px-3 py-2 hover:bg-slate-50">Save</button>
				{#if form && 'saved' in form && form.saved === a.id}<span class="pb-2 text-emerald-700"
						>Saved</span
					>{/if}
			</form>
		{/each}
	</div>
{/if}
