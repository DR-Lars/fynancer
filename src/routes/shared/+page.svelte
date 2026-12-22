<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate, formatIban } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const owedToYou = $derived(data.people.reduce((s, p) => s + Math.max(0, p.balanceCents), 0));
	const youOwe = $derived(data.people.reduce((s, p) => s + Math.max(0, -p.balanceCents), 0));
</script>

<svelte:head><title>Shared costs · Fynancer</title></svelte:head>

<h1 class="mb-2 text-2xl font-semibold">Shared costs</h1>
<p class="mb-6 text-sm text-slate-500">
	Who owes whom. Share a payment on its transaction page ("Share with someone"), add a cost someone
	else paid on the person's page, and link their repayment when it comes in. Everywhere in Fynancer
	only your own part counts: a shared payment for your part, a repayment not at all, and your part
	of what someone else paid as spending.
</p>

<div class="mb-6 grid gap-4 sm:grid-cols-2">
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-sm text-slate-500">Owed to you</p>
		<p class="text-2xl font-semibold text-emerald-700 tabular-nums">{formatCents(owedToYou)}</p>
	</div>
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-sm text-slate-500">You owe</p>
		<p class="text-2xl font-semibold text-red-700 tabular-nums">{formatCents(youOwe)}</p>
	</div>
</div>

{#if data.people.length}
	<ul class="mb-6 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
		{#each data.people as p (p.id)}
			<li>
				<a
					href="/shared/{p.id}"
					class="flex items-center justify-between gap-4 p-4 hover:bg-slate-50"
				>
					<span>
						<span class="font-medium">{p.name}</span>
						{#if p.iban}<span class="ml-2 text-xs text-slate-400">{formatIban(p.iban)}</span>{/if}
						<span class="block text-xs text-slate-400">
							{p.entries}
							{p.entries === 1 ? 'entry' : 'entries'}{#if p.lastDate}{' '}· last {formatDate(
									p.lastDate
								)}{/if}
						</span>
					</span>
					<span class="text-right tabular-nums">
						{#if p.balanceCents > 0}
							<span class="text-emerald-700">owes you {formatCents(p.balanceCents)}</span>
						{:else if p.balanceCents < 0}
							<span class="text-red-700">you owe {formatCents(-p.balanceCents)}</span>
						{:else}
							<span class="text-slate-400">settled</span>
						{/if}
					</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}

<form
	method="POST"
	action="?/add"
	use:enhance
	class="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm"
>
	<label>
		<span class="block text-xs text-slate-500">Name</span>
		<input name="name" required class="rounded-md border-slate-300 text-sm" />
	</label>
	<label>
		<span class="block text-xs text-slate-500">IBAN (optional, to recognise repayments)</span>
		<input name="iban" class="w-72 rounded-md border-slate-300 text-sm" />
	</label>
	<button class="rounded-md bg-slate-900 px-3 py-2 text-white">Add person</button>
	{#if form?.error}<span class="text-red-700">{form.error}</span>{/if}
</form>
