<script lang="ts">
	import LineChart from '$lib/components/LineChart.svelte';
	import { formatCents, formatDate } from '$lib/format';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const monthLabel = (d: string) =>
		new Date(d + 'T00:00:00Z').toLocaleDateString('nl-BE', {
			month: 'short',
			year: '2-digit',
			timeZone: 'UTC'
		});
	const latest = $derived(data.points.at(-1));
	const unknown = $derived(data.series.filter((s) => !s.known && !s.business));
	const totalCost = $derived(data.positions.reduce((s, p) => s + (p.costCents ?? 0), 0));
	const totalValue = $derived(data.positions.reduce((s, p) => s + p.marketValueCents, 0));
	const qty = (v: string | null) =>
		v === null ? '–' : Number(v).toLocaleString('nl-BE', { maximumFractionDigits: 6 });
</script>

<svelte:head><title>Net worth · Fynancer</title></svelte:head>

<div class="mb-6 flex flex-wrap items-center justify-between gap-4">
	<div>
		<h1 class="text-2xl font-semibold">Net worth</h1>
		<p class="text-sm text-slate-500">
			Cash accounts and investments marked as your own, at the end of each month.
		</p>
	</div>
	<nav class="flex gap-1 rounded-lg bg-white p-1 text-sm shadow-sm">
		{#each [12, 24, 60] as m (m)}
			<a
				href="?months={m}"
				class="rounded-md px-3 py-1 {data.months === m
					? 'bg-slate-900 text-white'
					: 'text-slate-600 hover:bg-slate-100'}">{m} months</a
			>
		{/each}
	</nav>
</div>

{#if unknown.length}
	<p class="mb-4 rounded-md bg-amber-50 p-3 text-sm text-amber-800">
		Not included yet, because their balance is unknown: {unknown.map((s) => s.name).join(', ')}.
		Enter one known balance per account on the
		<a href="/accounts" class="underline">accounts page</a>; the history is calculated from the
		transactions.
	</p>
{/if}

<section class="mb-6 rounded-xl border border-slate-200 bg-white p-5">
	<div class="mb-3 flex items-baseline justify-between">
		<h2 class="font-semibold">Total</h2>
		{#if latest}<p class="text-xl font-semibold tabular-nums">
				{formatCents(latest.cents)}
				<span class="text-sm font-normal text-slate-500">on {formatDate(latest.date)}</span>
			</p>{/if}
	</div>
	<LineChart points={data.points} label="Net worth" dateLabel={monthLabel} />
</section>

<div class="grid gap-6 lg:grid-cols-2">
	<section class="rounded-xl border border-slate-200 bg-white p-5">
		<h2 class="mb-3 font-semibold">Per account</h2>
		<table class="w-full text-sm">
			<tbody>
				{#each data.series as s (s.name)}
					<tr class="border-t border-slate-100">
						<td class="py-2">{s.name}</td>
						<td class="text-slate-500">{s.business ? 'business · not counted' : s.type}</td>
						<td class="text-right tabular-nums">
							{#if s.latest !== null && s.latest !== undefined}{formatCents(
									s.latest
								)}{#if s.estimated}<span class="block text-xs text-slate-400"
										>amount invested (no snapshot yet)</span
									>{/if}{:else}<span class="text-xs text-slate-400">unknown</span>{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</section>

	<section class="rounded-xl border border-slate-200 bg-white p-5">
		<h2 class="mb-3 font-semibold">Investments</h2>
		{#if data.positions.length === 0}
			<p class="text-sm text-slate-500">
				Import a Keytrade portfolio export (.xlsx) on the <a href="/import" class="underline"
					>import page</a
				>.
			</p>
		{:else}
			<table class="w-full text-sm">
				<thead class="text-left text-xs text-slate-500">
					<tr
						><th class="py-1">Fund</th><th class="text-right">Quantity</th><th class="text-right"
							>Invested</th
						><th class="text-right">Value</th><th class="text-right">Return</th></tr
					>
				</thead>
				<tbody>
					{#each data.positions as p (`${p.accountId}-${p.symbol}`)}
						{@const ret = p.costCents ? (p.marketValueCents - p.costCents) / p.costCents : null}
						<tr class="border-t border-slate-100">
							<td class="py-2"
								>{p.name}<span class="block text-xs text-slate-400"
									>{p.symbol} · {p.accountName} · {formatDate(p.date)}</span
								></td
							>
							<td class="pl-3 text-right whitespace-nowrap tabular-nums">{qty(p.quantity)}</td>
							<td class="pl-3 text-right whitespace-nowrap tabular-nums"
								>{formatCents(p.costCents)}</td
							>
							<td class="pl-3 text-right whitespace-nowrap tabular-nums"
								>{formatCents(p.marketValueCents)}</td
							>
							<td
								class="text-right tabular-nums {ret === null
									? ''
									: ret >= 0
										? 'text-emerald-700'
										: 'text-red-700'}"
							>
								{ret === null ? '–' : `${(ret * 100).toFixed(1)}%`}
							</td>
						</tr>
					{/each}
					<tr class="border-t border-slate-300 font-medium">
						<td class="py-2">Total</td><td></td>
						<td class="pl-3 text-right whitespace-nowrap tabular-nums">{formatCents(totalCost)}</td>
						<td class="pl-3 text-right whitespace-nowrap tabular-nums">{formatCents(totalValue)}</td
						>
						<td></td>
					</tr>
				</tbody>
			</table>
		{/if}
	</section>
</div>
