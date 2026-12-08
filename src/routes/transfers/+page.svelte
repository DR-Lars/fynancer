<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const suggested = $derived(data.transfers.filter((t) => t.status === 'suggested'));
	const confirmed = $derived(data.transfers.filter((t) => t.status === 'confirmed'));
</script>

<svelte:head><title>Transfers · Fynancer</title></svelte:head>

<div class="mb-2 flex items-center justify-between">
	<h1 class="text-2xl font-semibold">Transfers between own accounts</h1>
	<form method="POST" action="?/rerun" use:enhance>
		<button class="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50">
			Detect again
		</button>
	</form>
</div>
<p class="mb-6 text-sm text-slate-500">
	These don't count as income or spending. Matching: same amount on two of your own accounts within
	3 days, or a counterparty IBAN that is one of your accounts (set IBANs on the
	<a href="/accounts" class="underline">accounts page</a>).
</p>

{#if form && 'rerun' in form && form.rerun}
	<p class="mb-4 rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">
		{form.rerun.confirmed} transfers recognised, {form.rerun.suggested} to review.
	</p>
{/if}

{#snippet table(rows: typeof data.transfers, review: boolean)}
	<table class="w-full rounded-xl bg-white text-sm">
		<thead class="text-left text-slate-500">
			<tr>
				<th class="p-2">From</th><th>To</th><th>Why</th><th class="text-right">Amount</th><th></th>
			</tr>
		</thead>
		<tbody>
			{#each rows as t (t.id)}
				<tr class="border-t border-slate-100">
					<td class="p-2">
						{#if t.outAccount}{t.outAccount}<span class="block text-xs text-slate-400"
								>{formatDate(t.outDate)}</span
							>{:else}<span class="text-slate-400">not imported</span>{/if}
					</td>
					<td>
						{#if t.inAccount}{t.inAccount}<span class="block text-xs text-slate-400"
								>{formatDate(t.inDate)}</span
							>{:else}<span class="text-slate-400">not imported</span>{/if}
					</td>
					<td class="text-slate-600">
						{t.reason}{#if t.manual}<span class="ml-1 text-xs text-emerald-700"
								>(confirmed by you)</span
							>{/if}
					</td>
					<td class="p-2 text-right tabular-nums">{formatCents(t.amountCents, t.currency)}</td>
					<td class="p-2 text-right whitespace-nowrap">
						{#if review}
							<form method="POST" action="?/confirm" use:enhance class="inline">
								<input type="hidden" name="id" value={t.id} />
								<button class="rounded-md bg-slate-900 px-2 py-1 text-xs text-white"
									>Transfer</button
								>
							</form>
						{/if}
						<form method="POST" action="?/reject" use:enhance class="inline">
							<input type="hidden" name="id" value={t.id} />
							<button class="rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50"
								>Not a transfer</button
							>
						</form>
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
{/snippet}

<h2 class="mb-2 text-lg font-semibold">To review ({suggested.length})</h2>
{#if suggested.length}
	<p class="mb-2 text-sm text-slate-500">
		Same amount and dates, but no IBAN proves it. These still count as income and spending until you
		confirm them.
	</p>
	{@render table(suggested, true)}
{:else}
	<p class="text-sm text-slate-500">Nothing to review.</p>
{/if}

<h2 class="mt-8 mb-2 text-lg font-semibold">Recognised ({confirmed.length})</h2>
{#if confirmed.length}
	{@render table(confirmed, false)}
{:else}
	<p class="text-sm text-slate-500">
		None yet. Mark accounts as your own and fill in their IBANs on the accounts page.
	</p>
{/if}
