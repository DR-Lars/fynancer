<script lang="ts">
	import LineChart from '$lib/components/LineChart.svelte';
	import { formatCents, formatDate } from '$lib/format';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const f = $derived(data.forecast);
	const points = $derived(
		f
			? [
					{ date: f.start, cents: f.startCents },
					...f.monthEnds.map((m) => ({ date: m.date, cents: m.cents }))
				]
			: []
	);
	const label = (d: string) =>
		new Date(d + 'T00:00:00Z').toLocaleDateString('nl-BE', {
			day: 'numeric',
			month: 'short',
			timeZone: 'UTC'
		});
</script>

<svelte:head><title>Forecast · Fynancer</title></svelte:head>

<div class="mb-6 flex flex-wrap items-center justify-between gap-4">
	<div>
		<h1 class="text-2xl font-semibold">Cash-flow forecast</h1>
		<p class="text-sm text-slate-500">
			Current balances plus the expected <a href="/recurring" class="underline"
				>recurring payments and income</a
			>.
		</p>
	</div>
	<nav class="flex gap-1 rounded-lg bg-white p-1 text-sm shadow-sm">
		{#each [1, 3, 6, 12] as m (m)}
			<a
				href="?months={m}"
				class="rounded-md px-3 py-1 {data.months === m
					? 'bg-slate-900 text-white'
					: 'text-slate-600 hover:bg-slate-100'}">{m} mo</a
			>
		{/each}
	</nav>
</div>

{#if !f}
	<p class="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
		A forecast needs at least one cash account with a known balance. KBC exports include it; for
		other banks, enter today's balance on the <a href="/accounts" class="underline">accounts page</a
		>.
	</p>
{:else}
	{#if f.lowest.cents < 0}
		<p class="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-800">
			⚠ Your total balance is expected to go below zero: {formatCents(f.lowest.cents)} on {formatDate(
				f.lowest.date
			)}.
		</p>
	{/if}
	{#if f.missingBalance.length}
		<p class="mb-4 rounded-md bg-amber-50 p-3 text-sm text-amber-800">
			Not included (balance unknown): {f.missingBalance.join(', ')}. Set a known balance on the
			<a href="/accounts" class="underline">accounts page</a>.
		</p>
	{/if}

	<div class="mb-6 grid gap-4 sm:grid-cols-3">
		<div class="rounded-xl border border-slate-200 bg-white p-4">
			<p class="text-xs text-slate-500">Now ({formatDate(f.start)})</p>
			<p class="mt-1 text-xl font-semibold tabular-nums">{formatCents(f.startCents)}</p>
		</div>
		<div class="rounded-xl border border-slate-200 bg-white p-4">
			<p class="text-xs text-slate-500">End of this month</p>
			<p class="mt-1 text-xl font-semibold tabular-nums">{formatCents(f.monthEnds[0].cents)}</p>
		</div>
		<div class="rounded-xl border border-slate-200 bg-white p-4">
			<p class="text-xs text-slate-500">Lowest point</p>
			<p class="mt-1 text-xl font-semibold tabular-nums {f.lowest.cents < 0 ? 'text-red-700' : ''}">
				{formatCents(f.lowest.cents)}
			</p>
			<p class="text-xs text-slate-400">on {formatDate(f.lowest.date)}</p>
		</div>
	</div>

	<section class="mb-6 rounded-xl border border-slate-200 bg-white p-5">
		<h2 class="mb-3 font-semibold">Expected total balance at each month end</h2>
		<LineChart {points} label="Expected balance" dateLabel={label} dashedFrom={0} />
		<p class="mt-2 text-xs text-slate-400">
			Accounts: {f.accounts.map((a) => `${a.name} ${formatCents(a.cents)}`).join(' · ')}. One-off
			spending isn't predicted, so the real balance will usually be lower.
		</p>
	</section>

	<section class="rounded-xl border border-slate-200 bg-white p-5">
		<h2 class="mb-3 font-semibold">Expected payments and income ({f.items.length})</h2>
		{#if f.items.length === 0}
			<p class="text-sm text-slate-500">No recurring items detected for these accounts.</p>
		{:else}
			<table class="w-full text-sm">
				<tbody>
					{#each f.items as i, n (n)}
						<tr class="border-t border-slate-100">
							<td class="py-1.5 whitespace-nowrap">{formatDate(i.date)}</td>
							<td
								>{i.label}{#if i.late}<span
										class="ml-1 rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800"
										>late, still expected</span
									>{/if}</td
							>
							<td class="text-slate-500">{i.accountName}</td>
							<td
								class="text-right tabular-nums {i.amountCents < 0
									? 'text-red-700'
									: 'text-emerald-700'}">{formatCents(i.amountCents)}</td
							>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
	</section>
{/if}
