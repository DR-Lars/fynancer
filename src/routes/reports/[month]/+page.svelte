<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const r = $derived(data.report.content);

	const monthLabel = (ym: string) =>
		new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-GB', {
			month: 'long',
			year: 'numeric',
			timeZone: 'UTC'
		});
	const delta = (now: number, before: number) => {
		const d = now - before;
		return d === 0 ? '±0' : `${d > 0 ? '+' : '−'}${formatCents(Math.abs(d))}`;
	};
	const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)} %`);
	const maxCat = $derived(
		Math.max(1, ...r.categories.map((c) => Math.max(c.cents, c.previousCents)))
	);
	let busy = $state(false);
	const act =
		() =>
		({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			busy = true;
			return update({ reset: false }).finally(() => (busy = false));
		};
</script>

<svelte:head><title>Report {monthLabel(r.month)} · Fynancer</title></svelte:head>

<div class="mb-1 flex flex-wrap items-center justify-between gap-3 print:hidden">
	<a href="/reports" class="text-sm text-slate-500 hover:underline">← Reports</a>
	<div class="flex flex-wrap items-center gap-2 text-sm">
		<form method="POST" action="?/regenerate" use:enhance={() => act()}>
			<button
				class="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50"
				disabled={busy}>Make again</button
			>
		</form>
		<form method="POST" action="?/send" use:enhance={() => act()}>
			<button
				class="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40"
				disabled={!data.canEmail || busy}
				title={data.canEmail ? `To ${data.to}` : 'Set up email on the reports page first'}
				>Email</button
			>
		</form>
		<button
			class="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50"
			onclick={() => window.print()}>Print / PDF</button
		>
	</div>
</div>
{#if form && 'sent' in form}<p class="mb-2 text-sm text-emerald-700 print:hidden">
		Emailed to {form.sent}.
	</p>{/if}
{#if form && 'mailError' in form}<p class="mb-2 text-sm text-red-700 print:hidden">
		{form.mailError}
	</p>{/if}

<h1 class="text-2xl font-semibold">{monthLabel(r.month)}</h1>
<p class="mb-6 text-sm text-slate-500">
	{#if r.complete}
		Data up to {formatDate(r.dataUntil!)}.
	{:else}
		<span class="text-amber-800"
			>Incomplete: imported data only goes up to {r.dataUntil
				? formatDate(r.dataUntil)
				: '–'}.</span
		>
	{/if}
	Made {new Date(r.generatedAt).toLocaleString('nl-BE', {
		dateStyle: 'short',
		timeStyle: 'short'
	})}{data.report.emailedAt ? `, emailed to ${data.report.emailedTo}` : ''}. Only your own part of
	shared costs counts.
</p>

{#if data.report.aiSummary}
	<section class="mb-6 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed">
		{#each data.report.aiSummary.split(/\n\s*\n/) as p, i (i)}<p class="mb-2 last:mb-0">
				{p.replace(/\*\*/g, '')}
			</p>{/each}
		<p class="mt-2 text-xs text-slate-400">
			Written by {data.report.aiSummaryModel} from the figures below; check them before you act on it.
		</p>
	</section>
{/if}
{#if data.aiModel}
	<form method="POST" action="?/summary" use:enhance={() => act()} class="mb-6 print:hidden">
		<button
			class="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50"
			disabled={busy}
			>{busy
				? 'Working…'
				: data.report.aiSummary
					? 'Write the summary again'
					: 'Write a summary'}</button
		>
		{#if form && 'aiError' in form}<span class="ml-2 text-sm text-red-700">{form.aiError}</span
			>{/if}
	</form>
{/if}

<div class="mb-6 grid gap-4 sm:grid-cols-4">
	{#each [['Income', r.totals.incomeCents, r.previous.incomeCents], ['Spending', -r.totals.expenseCents, -r.previous.expenseCents]] as [label, now, before] (label)}
		<div class="rounded-xl border border-slate-200 bg-white p-4">
			<p class="text-sm text-slate-500">{label}</p>
			<p class="text-xl font-semibold tabular-nums">{formatCents(now as number)}</p>
			<p class="text-xs text-slate-400">
				{delta(now as number, before as number)} vs previous month
			</p>
		</div>
	{/each}
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-sm text-slate-500">Net</p>
		<p class="text-xl font-semibold tabular-nums {r.totals.netCents < 0 ? 'text-red-700' : ''}">
			{formatCents(r.totals.netCents)}
		</p>
		<p class="text-xs text-slate-400">savings rate {pct(r.totals.savingsRate)}</p>
	</div>
	<div class="rounded-xl border border-slate-200 bg-white p-4">
		<p class="text-sm text-slate-500">Net worth</p>
		<p class="text-xl font-semibold tabular-nums">{formatCents(r.netWorth.endCents)}</p>
		<p class="text-xs text-slate-400">
			{r.netWorth.endCents !== null && r.netWorth.previousEndCents !== null
				? `${delta(r.netWorth.endCents, r.netWorth.previousEndCents)} this month`
				: ''}{r.netWorth.estimated ? ' · partly estimated' : ''}
		</p>
	</div>
</div>

<div class="grid gap-6 lg:grid-cols-2">
	<section class="break-inside-avoid rounded-xl border border-slate-200 bg-white p-5">
		<h2 class="mb-1 font-semibold">Spending per category</h2>
		<p class="mb-3 text-xs text-slate-500">
			Dark: this month · light: the month before. 3-month average {formatCents(
				-r.averageExpenseCents
			)}.
		</p>
		<ul class="space-y-2 text-sm">
			{#each r.categories.filter((c) => c.cents > 0 || c.previousCents > 0) as c (c.name)}
				<li>
					<div class="flex justify-between gap-2">
						<span>{c.name}</span>
						<span class="tabular-nums"
							>{formatCents(c.cents)}
							<span class="text-xs text-slate-400">{delta(c.cents, c.previousCents)}</span></span
						>
					</div>
					<div class="mt-1 h-1.5 rounded bg-slate-100">
						<div
							class="h-1.5 rounded bg-slate-800"
							style="width:{(Math.max(0, c.cents) / maxCat) * 100}%"
						></div>
					</div>
					<div class="mt-0.5 h-1 rounded bg-slate-50">
						<div
							class="h-1 rounded bg-slate-300"
							style="width:{(Math.max(0, c.previousCents) / maxCat) * 100}%"
						></div>
					</div>
				</li>
			{/each}
		</ul>
	</section>

	<div class="space-y-6">
		{#if r.budgets.length}
			<section class="break-inside-avoid rounded-xl border border-slate-200 bg-white p-5">
				<h2 class="mb-3 font-semibold">Budgets</h2>
				<ul class="space-y-2 text-sm">
					{#each r.budgets as b (b.name)}
						{@const over = b.spentCents > b.budgetCents}
						<li>
							<div class="flex justify-between gap-2">
								<span>{b.name}</span>
								<span class="tabular-nums {over ? 'text-red-700' : ''}"
									>{formatCents(b.spentCents)} / {formatCents(b.budgetCents)}</span
								>
							</div>
							<div class="mt-1 h-1.5 rounded bg-slate-100">
								<div
									class="h-1.5 rounded {over ? 'bg-red-600' : 'bg-sky-600'}"
									style="width:{Math.min(100, (b.spentCents / b.budgetCents) * 100)}%"
								></div>
							</div>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if r.savings.length || r.pension.length}
			<section class="break-inside-avoid rounded-xl border border-slate-200 bg-white p-5 text-sm">
				<h2 class="mb-3 font-semibold">Put aside</h2>
				<ul class="space-y-1">
					{#each r.savings as s (s.name)}
						<li class="flex justify-between gap-2">
							<span
								>{s.name}
								<span class="text-xs text-slate-400"
									>{s.role === 'short_term' ? 'short term' : 'long term'}</span
								></span
							>
							<span class="tabular-nums">
								{formatCents(s.putAsideCents)}{#if s.targetCents}<span
										class="text-xs text-slate-400"
									>
										/ {formatCents(s.targetCents)}</span
									>
									{s.putAsideCents >= s.targetCents ? '✓' : ''}{/if}
							</span>
						</li>
						{#if s.spentCents < 0}
							<li class="text-xs text-amber-800">
								{formatCents(-s.spentCents)} paid directly from {s.name}
							</li>
						{/if}
					{/each}
					{#each r.pension as p (p.name)}
						<li class="flex justify-between gap-2">
							<span
								>{p.name} <span class="text-xs text-slate-400">pension savings {p.year}</span></span
							>
							<span class="tabular-nums"
								>{formatCents(p.paidCents)}{#if p.capCents}<span class="text-xs text-slate-400">
										/ {formatCents(p.capCents)}</span
									>{/if}</span
							>
						</li>
					{/each}
				</ul>
				{#if r.netWorth.portfolioEndCents !== null}
					<p class="mt-3 text-xs text-slate-500">
						Portfolio {formatCents(r.netWorth.portfolioEndCents)}{r.netWorth
							.portfolioPreviousEndCents !== null
							? ` (${delta(r.netWorth.portfolioEndCents, r.netWorth.portfolioPreviousEndCents)})`
							: ''}
					</p>
				{/if}
			</section>
		{/if}

		{#if r.recurring.new.length || r.recurring.priceChanges.length || r.recurring.stopped.length}
			<section class="break-inside-avoid rounded-xl border border-slate-200 bg-white p-5 text-sm">
				<h2 class="mb-3 font-semibold">Subscriptions and recurring payments</h2>
				<ul class="space-y-1">
					{#each r.recurring.new as x (x.label + 'n')}
						<li>New: {x.label} · {formatCents(x.amountCents)} {x.interval}</li>
					{/each}
					{#each r.recurring.priceChanges as x (x.label + 'p')}
						<li>
							Price changed: {x.label} · {formatCents(x.fromCents)} → {formatCents(x.toCents)}
						</li>
					{/each}
					{#each r.recurring.stopped as x (x.label + 's')}
						<li class="text-slate-500">
							Stopped: {x.label} · {formatCents(x.amountCents)}
							{x.interval}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if r.shared.length || r.alerts.total || r.documentsWaiting}
			<section class="break-inside-avoid rounded-xl border border-slate-200 bg-white p-5 text-sm">
				<h2 class="mb-3 font-semibold">To look at</h2>
				<ul class="space-y-1">
					{#each r.shared as s (s.name)}
						<li>
							{s.balanceCents > 0
								? `${s.name} owes you ${formatCents(s.balanceCents)}`
								: `You owe ${s.name} ${formatCents(-s.balanceCents)}`}
						</li>
					{/each}
					{#if r.documentsWaiting}
						<li>
							<a href="/documents" class="underline">{r.documentsWaiting} documents</a> waiting for a
							transaction
						</li>
					{/if}
					{#if r.alerts.total}
						<li>
							<a href="/alerts" class="underline">{r.alerts.total} alerts</a> this month{r.alerts
								.critical
								? `, ${r.alerts.critical} critical`
								: ''}
						</li>
						{#each r.alerts.top as a (a.title)}
							<li class="text-xs text-slate-500">
								{a.severity === 'critical' ? '⛔' : a.severity === 'warning' ? '⚠' : 'ℹ'}
								{a.title}
							</li>
						{/each}
					{/if}
				</ul>
			</section>
		{/if}
	</div>
</div>
