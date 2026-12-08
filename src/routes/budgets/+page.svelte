<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { formatCents } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	type Line = (typeof data.lines)[number] | (typeof data.lines)[number]['children'][number];

	const shift = (n: number) => {
		const d = new Date(data.month + '-01T00:00:00Z');
		d.setUTCMonth(d.getUTCMonth() + n);
		const p = new URLSearchParams(page.url.searchParams);
		p.set('month', d.toISOString().slice(0, 7));
		return `?${p}`;
	};
	const scopeHref = (scope: string) => {
		const p = new URLSearchParams(page.url.searchParams);
		p.set('scope', scope);
		return `?${p}`;
	};
	const monthName = $derived(
		new Date(data.month + '-01T00:00:00Z').toLocaleDateString('nl-BE', {
			month: 'long',
			year: 'numeric',
			timeZone: 'UTC'
		})
	);
	const euros = (c: number | null) => (c === null ? '' : (c / 100).toFixed(2).replace('.', ','));
	const keep =
		() =>
		async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) =>
			update({ reset: false });
	const budgetOf = (l: Line) =>
		'effectiveBudgetCents' in l ? l.effectiveBudgetCents : l.budgetCents;
	const over = $derived(
		data.lines.filter(
			(l) => l.effectiveBudgetCents !== null && l.spentCents > l.effectiveBudgetCents
		)
	);
	const txHref = (l: Line) =>
		`/transactions?direction=out&category=${l.categoryId}&from=${data.month}-01&to=${data.month}-31`;
</script>

<svelte:head><title>Budgets · Fynancer</title></svelte:head>

<div class="mb-6 flex flex-wrap items-center justify-between gap-4">
	<div>
		<h1 class="text-2xl font-semibold">Budgets</h1>
		<p class="text-sm text-slate-500">
			Monthly budget per category. The same amount applies every month.
		</p>
	</div>
	<div class="flex items-center gap-3 text-sm">
		<nav class="flex gap-1 rounded-lg bg-white p-1 shadow-sm">
			<a
				href={scopeHref('personal')}
				class="rounded-md px-3 py-1 {data.scope === 'personal'
					? 'bg-slate-900 text-white'
					: 'text-slate-600 hover:bg-slate-100'}">All personal accounts</a
			>
			<a
				href={scopeHref('main')}
				class="rounded-md px-3 py-1 {data.scope === 'main'
					? 'bg-slate-900 text-white'
					: 'text-slate-600 hover:bg-slate-100'}">Main account only</a
			>
		</nav>
		<a href={shift(-1)} class="rounded-md border border-slate-300 bg-white px-2 py-1">←</a>
		<span class="w-36 text-center font-medium">{monthName}</span>
		<a href={shift(1)} class="rounded-md border border-slate-300 bg-white px-2 py-1">→</a>
	</div>
</div>

{#if form && 'error' in form}<p class="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-700">
		{form.error}
	</p>{/if}

<div class="mb-6 grid gap-4 sm:grid-cols-3">
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-xs text-slate-500">Budgeted categories</p>
		<p class="mt-1 text-xl font-semibold tabular-nums">
			{formatCents(data.totalSpentInBudgetedCents)}
			<span class="text-sm font-normal text-slate-500">of {formatCents(data.totalBudgetCents)}</span
			>
		</p>
	</div>
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-xs text-slate-500">Over budget</p>
		<p class="mt-1 text-xl font-semibold {over.length ? 'text-red-700' : ''}">{over.length}</p>
		{#if over.length}<p class="truncate text-xs text-slate-400">
				{over.map((l) => l.name).join(', ')}
			</p>{/if}
	</div>
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-xs text-slate-500">All spending this month</p>
		<p class="mt-1 text-xl font-semibold tabular-nums">{formatCents(data.totalSpentCents)}</p>
		{#if data.uncategorisedCents}<a href="/review" class="text-xs text-amber-700 hover:underline"
				>{formatCents(data.uncategorisedCents)} not categorised yet</a
			>{/if}
	</div>
</div>

{#snippet bar(l: Line, sub: boolean)}
	{@const budget = budgetOf(l)}
	{@const ratio = budget ? l.spentCents / budget : 0}
	<div
		class="grid grid-cols-[minmax(10rem,14rem)_1fr_7rem_9rem] items-center gap-4 py-1.5 {sub
			? 'pl-6 text-slate-600'
			: ''}"
	>
		<a href={txHref(l)} class="truncate hover:underline {sub ? '' : 'font-medium'}">{l.name}</a>
		<div
			class="relative h-3 rounded bg-slate-100"
			title={budget ? `${Math.round(ratio * 100)}% of budget` : 'No budget'}
		>
			{#if budget}
				<div
					class="h-3 rounded-r-[4px] {ratio > 1
						? 'bg-red-500'
						: ratio > data.monthProgress + 0.1
							? 'bg-amber-500'
							: 'bg-[#257de0]'}"
					style="width: {Math.min(100, ratio * 100)}%"
				></div>
				{#if data.monthProgress > 0 && data.monthProgress < 1}
					<div
						class="absolute top-[-2px] h-4 w-0.5 bg-slate-400"
						style="left: {data.monthProgress * 100}%"
						title="Share of the month passed"
					></div>
				{/if}
			{/if}
		</div>
		<span class="text-right tabular-nums {budget && l.spentCents > budget ? 'text-red-700' : ''}">
			{formatCents(l.spentCents)}
			{#if budget && l.spentCents > budget}<span class="block text-[11px]"
					>+{formatCents(l.spentCents - budget)}</span
				>{/if}
		</span>
		<form method="POST" action="?/set" use:enhance={keep} class="flex items-center gap-1">
			<input type="hidden" name="categoryId" value={l.categoryId} />
			<input
				name="amount"
				inputmode="decimal"
				value={euros(l.budgetCents)}
				placeholder={'effectiveBudgetCents' in l &&
				l.effectiveBudgetCents !== null &&
				l.budgetCents === null
					? `${euros(l.effectiveBudgetCents)} (sum)`
					: l.averageCents
						? `avg ${euros(l.averageCents)}`
						: '–'}
				onchange={(e) => e.currentTarget.form?.requestSubmit()}
				class="w-full rounded-md border-slate-200 py-1 text-right text-xs"
			/>
		</form>
	</div>
{/snippet}

<section class="rounded-xl border border-slate-200 bg-white p-5 text-sm">
	<div class="grid grid-cols-[minmax(10rem,14rem)_1fr_7rem_9rem] gap-4 pb-2 text-xs text-slate-500">
		<span>Category</span><span>Used (vertical line: how far the month is)</span><span
			class="text-right">Spent</span
		><span class="text-right">Budget / month (€)</span>
	</div>
	{#each data.lines as l (l.categoryId)}
		<div class="border-t border-slate-100 py-1">
			{@render bar(l, false)}
			{#each l.children as c (c.categoryId)}
				{@render bar(c, true)}
			{/each}
		</div>
	{/each}
	<p class="mt-3 text-xs text-slate-400">
		Type a budget and press Enter or leave the field; empty removes it. A main category without its
		own budget uses the sum of its subcategory budgets. Transfers and business accounts don't count.
	</p>
</section>
