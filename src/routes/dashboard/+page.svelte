<script lang="ts">
	import CategoryBars from '$lib/components/CategoryBars.svelte';
	import MonthlyChart from '$lib/components/MonthlyChart.svelte';
	import { formatCents, formatDate } from '$lib/format';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const periods = [
		['3m', '3 months'],
		['6m', '6 months'],
		['12m', '12 months'],
		['24m', '24 months']
	] as const;
	const monthName = (m: string) =>
		new Date(m + '-01T00:00:00Z').toLocaleDateString('nl-BE', {
			month: 'long',
			year: 'numeric',
			timeZone: 'UTC'
		});
	const pct = (r: number | null) => (r === null ? '–' : `${Math.round(r * 100)}%`);
	const netWorth = $derived(data.accounts.reduce((s, a) => s + (a.balanceCents ?? 0), 0));
	const withBalance = $derived(data.accounts.filter((a) => a.balanceCents !== null).length);
</script>

<svelte:head><title>Dashboard · Fynancer</title></svelte:head>

<div class="mb-6 flex flex-wrap items-center justify-between gap-4">
	<div>
		<h1 class="text-2xl font-semibold">Dashboard</h1>
		<p class="text-sm text-slate-500">
			{formatDate(data.range.from)} – {formatDate(data.range.to)} · data up to {formatDate(
				data.range.last
			)} · transfers between your own accounts and business accounts excluded
		</p>
	</div>
	<nav class="flex gap-1 rounded-lg bg-white p-1 text-sm shadow-sm">
		{#each periods as [key, label] (key)}
			<a
				href="?p={key}"
				class="rounded-md px-3 py-1 {data.period === key
					? 'bg-slate-900 text-white'
					: 'text-slate-600 hover:bg-slate-100'}">{label}</a
			>
		{/each}
	</nav>
</div>

<div class="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-xs text-slate-500">Income</p>
		<p class="mt-1 text-xl font-semibold tabular-nums">{formatCents(data.totals.incomeCents)}</p>
	</div>
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-xs text-slate-500">Spending</p>
		<p class="mt-1 text-xl font-semibold tabular-nums">{formatCents(-data.totals.spendingCents)}</p>
		<p class="text-xs text-slate-400">{formatCents(-data.totals.avgSpendingCents)} per month</p>
	</div>
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-xs text-slate-500">Net</p>
		<p class="mt-1 text-xl font-semibold tabular-nums">{formatCents(data.totals.netCents)}</p>
	</div>
	<a
		href="/envelopes"
		class="rounded-xl border border-slate-200 bg-white p-4 hover:border-slate-300"
	>
		<p class="text-xs text-slate-500">Put aside</p>
		{#if data.hasRoles}
			<p class="mt-1 text-xl font-semibold tabular-nums">
				{formatCents(data.totals.putAsideShortCents + data.totals.putAsideLongCents)}
			</p>
			<p class="text-xs text-slate-400">
				short {formatCents(data.totals.putAsideShortCents)} · long {formatCents(
					data.totals.putAsideLongCents
				)} · {pct(data.totals.putAsideRate)} of income
			</p>
		{:else}
			<p class="mt-1 text-sm text-slate-500">Set account roles →</p>
		{/if}
		<p class="text-xs text-slate-400">savings rate {pct(data.totals.savingsRate)}</p>
	</a>
	<a href="/review" class="rounded-xl border border-slate-200 bg-white p-4 hover:border-slate-300">
		<p class="text-xs text-slate-500">Uncategorised</p>
		<p class="mt-1 text-xl font-semibold tabular-nums {data.uncategorised ? 'text-amber-700' : ''}">
			{data.uncategorised}
		</p>
		<p class="text-xs text-slate-400">transactions to sort →</p>
	</a>
</div>

{#if data.alerts.count > 0}
	<section class="mb-6 rounded-xl border border-amber-200 bg-amber-50/50 p-4">
		<div class="mb-2 flex items-baseline justify-between">
			<h2 class="font-semibold">
				{data.alerts.count} new {data.alerts.count === 1 ? 'alert' : 'alerts'}
			</h2>
			<a href="/alerts" class="text-xs text-slate-600 hover:underline">all alerts →</a>
		</div>
		<ul class="space-y-1 text-sm">
			{#each data.alerts.top as a (a.id)}
				<li class="flex gap-2">
					<span aria-hidden="true"
						>{a.severity === 'critical' ? '⛔' : a.severity === 'warning' ? '⚠' : 'ℹ'}</span
					>
					<a href={a.href ?? '/alerts'} class="hover:underline">{a.title}</a>
					<span class="text-slate-400">{formatDate(a.date)}</span>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<div class="grid gap-6 lg:grid-cols-5">
	<section class="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-3">
		<h2 class="mb-3 font-semibold">Income and spending per month</h2>
		<MonthlyChart
			months={data.monthly}
			selected={data.selectedMonth}
			hrefFor={(m) =>
				data.selectedMonth === m ? `?p=${data.period}` : `?p=${data.period}&month=${m}`}
		/>
	</section>

	<section class="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
		<div class="mb-3 flex items-baseline justify-between">
			<h2 class="font-semibold">
				Spending by category
				<span class="font-normal text-slate-500"
					>· {data.selectedMonth ? monthName(data.selectedMonth) : 'whole period'}</span
				>
			</h2>
			{#if data.selectedMonth}<a
					href="?p={data.period}"
					class="text-xs text-slate-500 hover:underline">whole period</a
				>{/if}
		</div>
		<CategoryBars
			items={data.byCategory}
			hrefFor={(i) =>
				`/transactions?direction=out&from=${data.range.catFrom}&to=${data.range.catTo}&category=${i.categoryId ?? 'none'}`}
		/>
	</section>
</div>

{#if data.budget.lines.length}
	<section class="mt-6 rounded-xl border border-slate-200 bg-white p-5">
		<div class="mb-3 flex items-baseline justify-between">
			<h2 class="font-semibold">
				Budgets <span class="font-normal text-slate-500"
					>· {new Date(data.budget.month + '-01T00:00:00Z').toLocaleDateString('nl-BE', {
						month: 'long',
						year: 'numeric',
						timeZone: 'UTC'
					})}</span
				>
			</h2>
			<a href="/budgets" class="text-xs text-slate-500 hover:underline"
				>{formatCents(data.budget.spentCents)} of {formatCents(data.budget.totalBudgetCents)} →</a
			>
		</div>
		<div class="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
			{#each data.budget.lines.slice(0, 6) as l (l.name)}
				{@const ratio = l.spentCents / l.budgetCents}
				<div>
					<div class="flex justify-between">
						<span>{l.name}</span><span
							class="tabular-nums {ratio > 1 ? 'text-red-700' : 'text-slate-600'}"
							>{formatCents(l.spentCents)} / {formatCents(l.budgetCents)}</span
						>
					</div>
					<div class="mt-1 h-2 rounded bg-slate-100">
						<div
							class="h-2 rounded-r-[4px] {ratio > 1 ? 'bg-red-500' : 'bg-[#257de0]'}"
							style="width: {Math.min(100, ratio * 100)}%"
						></div>
					</div>
				</div>
			{/each}
		</div>
	</section>
{/if}

<div class="mt-6 grid gap-6 lg:grid-cols-5">
	<section class="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-3">
		<div class="mb-3 flex items-baseline justify-between">
			<h2 class="font-semibold">Balances</h2>
			{#if withBalance}
				<p class="text-sm text-slate-500">
					Total of known balances: <span class="font-medium text-slate-900 tabular-nums"
						>{formatCents(netWorth)}</span
					>
				</p>
			{/if}
		</div>
		<table class="w-full text-sm">
			<tbody>
				{#each data.accounts as a (a.id)}
					<tr class="border-t border-slate-100">
						<td class="py-2">{a.name}</td>
						<td class="text-slate-500">{a.type}</td>
						<td class="text-right tabular-nums">
							{#if a.balanceCents !== null}
								{formatCents(a.balanceCents, a.currency)}
								<span class="text-xs text-slate-400">on {formatDate(a.balanceDate)}</span>
							{:else}
								<a href="/accounts" class="text-xs text-slate-400 hover:underline"
									>unknown: set a balance</a
								>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</section>

	<section class="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
		<div class="mb-3 flex items-baseline justify-between">
			<h2 class="font-semibold">Coming up</h2>
			<a href="/forecast" class="text-xs text-slate-500 hover:underline">forecast →</a>
		</div>
		{#if data.outlook}
			<p class="text-sm">
				Expected at the end of the month: <span class="font-medium tabular-nums"
					>{formatCents(data.outlook.endOfMonth.cents)}</span
				>
			</p>
			{#if data.outlook.lowest.cents < 0}
				<p class="mt-1 text-sm text-red-700">
					⚠ Below zero on {formatDate(data.outlook.lowest.date)} ({formatCents(
						data.outlook.lowest.cents
					)})
				</p>
			{/if}
			<ul class="mt-3 space-y-1 text-sm">
				{#each data.outlook.upcoming as i, n (n)}
					<li class="flex justify-between gap-2">
						<span class="truncate">{formatDate(i.date)} · {i.label}</span>
						<span class="tabular-nums {i.amountCents < 0 ? 'text-red-700' : 'text-emerald-700'}"
							>{formatCents(i.amountCents)}</span
						>
					</li>
				{:else}
					<li class="text-slate-500">No recurring items expected.</li>
				{/each}
			</ul>
		{:else}
			<p class="text-sm text-slate-500">
				Set a known balance on the <a href="/accounts" class="underline">accounts page</a> to see what's
				coming.
			</p>
		{/if}
	</section>
</div>
