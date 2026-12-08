<script lang="ts">
	import { formatCents } from '$lib/format';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	type Envelope = (typeof data.envelopes)[number];

	const monthName = (m: string) =>
		new Date(m + '-01T00:00:00Z').toLocaleDateString('nl-BE', {
			month: 'short',
			year: '2-digit',
			timeZone: 'UTC'
		});
	const savings = $derived(
		data.envelopes.filter((e) => e.role === 'short_term' || e.role === 'long_term')
	);
	const main = $derived(data.envelopes.filter((e) => e.role === 'main'));
	const other = $derived(data.envelopes.filter((e) => e.role === 'other'));
	const business = $derived(data.envelopes.filter((e) => e.role === 'business'));
	const noRoles = $derived(data.envelopes.every((e) => e.role === 'other'));
	const maxPut = (e: Envelope) =>
		Math.max(1, e.targetCents ?? 0, ...e.months.map((m) => Math.abs(m.putAside)));
	const cell = (c: number) => (c === 0 ? '–' : formatCents(c));
</script>

<svelte:head><title>Envelopes · Fynancer</title></svelte:head>

<div class="mb-6 flex flex-wrap items-center justify-between gap-4">
	<div>
		<h1 class="text-2xl font-semibold">Envelopes</h1>
		<p class="text-sm text-slate-500">
			Your accounts are your envelopes: what went into each one, what came out, and what was paid
			straight from it.
		</p>
	</div>
	<nav class="flex gap-1 rounded-lg bg-white p-1 text-sm shadow-sm">
		{#each [6, 12, 24] as m (m)}
			<a
				href="?months={m}"
				class="rounded-md px-3 py-1 {data.months === m
					? 'bg-slate-900 text-white'
					: 'text-slate-600 hover:bg-slate-100'}">{m} months</a
			>
		{/each}
	</nav>
</div>

{#if noRoles}
	<p class="mb-6 rounded-md bg-amber-50 p-3 text-sm text-amber-800">
		No roles set yet. On the <a href="/accounts" class="underline">accounts page</a>, mark your main
		account, your short- and long-term savings accounts and your business account.
	</p>
{/if}

{#each data.pension as p (p.accountId)}
	{@const ratio = p.capCents ? p.paidCents / p.capCents : 0}
	<section class="mb-6 rounded-xl border border-slate-200 bg-white p-5">
		<div class="mb-2 flex items-baseline justify-between gap-4">
			<h2 class="font-semibold">
				{p.name} <span class="font-normal text-slate-500">· pension savings {p.year}</span>
			</h2>
			{#if p.expectedTaxReductionCents !== null}
				<span class="text-sm"
					>expected tax reduction <strong class="tabular-nums"
						>{formatCents(p.expectedTaxReductionCents)}</strong
					>
					({p.taxRatePct}%)</span
				>
			{/if}
		</div>
		{#if p.capCents}
			<div class="relative mb-2 h-3 rounded bg-slate-100">
				<div
					class="h-3 rounded-r-[4px] {ratio > 1 ? 'bg-amber-500' : 'bg-[#257de0]'}"
					style="width: {Math.min(100, ratio * 100)}%"
				></div>
			</div>
		{/if}
		<p class="text-sm text-slate-600">
			Paid <strong class="tabular-nums">{formatCents(p.paidCents)}</strong> in {p.payments} payments{p.capCents
				? ` of the ${formatCents(p.capCents)} tax maximum`
				: ''}{p.capCents && p.remainingCents
				? ` · ${formatCents(p.remainingCents)} left this year`
				: p.capCents && p.paidCents > p.capCents
					? ` · ${formatCents(p.paidCents - p.capCents)} above the maximum gives no extra reduction`
					: ''}.
		</p>
		{#if p.payments === 0}
			<p class="mt-2 text-xs text-amber-700">
				No payments found yet: open a payment to your pension fund and use <em
					>Link to one of your accounts</em
				>, or fill in the fund's IBAN on the accounts page so payments to it are recognised
				automatically.
			</p>
		{/if}
		<p class="mt-2 text-xs text-slate-400">
			Belgian pension savings 2026: €1.050 at 30 % or €1.350 at 25 % (on the whole amount; only
			better than 30 % on €1.050 from €1.260). Change the maximum and rate on the <a
				href="/accounts"
				class="underline">accounts page</a
			> when they're indexed.
		</p>
	</section>
{/each}

{#snippet savingsCard(e: Envelope)}
	{@const current = e.months.at(-1)!}
	<section class="rounded-xl border border-slate-200 bg-white p-5">
		<div class="mb-1 flex items-baseline justify-between gap-4">
			<h2 class="font-semibold">
				{e.name} <span class="font-normal text-slate-500">· {data.roleLabels[e.role]}</span>
			</h2>
			{#if current.balance !== null}<span class="tabular-nums">{formatCents(current.balance)}</span
				>{/if}
		</div>
		<p class="mb-4 text-sm text-slate-600">
			On average <strong class="tabular-nums">{formatCents(e.averagePutAside)}</strong> put aside
			per month{#if e.targetCents}
				{' '}· target <span class="tabular-nums">{formatCents(e.targetCents)}</span>, reached in {e.monthsOnTarget}
				of {e.months.length} months{:else}
				{' '}· <a href="/accounts" class="underline">set a monthly target</a>{/if}.
		</p>
		{#if e.totalSpent < 0}
			<p class="mb-4 rounded-md bg-amber-50 p-2 text-sm text-amber-800">
				{formatCents(-e.totalSpent)} was paid directly from this account in this period{e.role ===
				'long_term'
					? ' (money left your long-term savings)'
					: ''}.
			</p>
		{/if}
		<table class="w-full text-sm">
			<thead class="text-left text-xs text-slate-500">
				<tr
					><th class="py-1">Month</th><th class="w-2/5">Put aside</th><th class="text-right">In</th
					><th class="text-right">Out</th><th class="text-right">Paid from it</th><th
						class="text-right">Balance</th
					></tr
				>
			</thead>
			<tbody>
				{#each [...e.months].reverse() as m (m.month)}
					{@const onTarget = e.targetCents !== null && m.putAside >= e.targetCents}
					<tr class="border-t border-slate-100">
						<td class="py-1.5 whitespace-nowrap">{monthName(m.month)}</td>
						<td class="pr-4">
							<div class="flex items-center gap-2">
								<div
									class="relative h-3 grow rounded-r bg-slate-100"
									title="Put aside {formatCents(m.putAside)}"
								>
									{#if m.putAside > 0}
										<div
											class="h-3 rounded-r-[4px] bg-[#257de0]"
											style="width: {(m.putAside / maxPut(e)) * 100}%"
										></div>
									{/if}
									{#if e.targetCents}
										<div
											class="absolute top-[-2px] h-4 w-0.5 bg-slate-500"
											style="left: {(e.targetCents / maxPut(e)) * 100}%"
											title="Target {formatCents(e.targetCents)}"
										></div>
									{/if}
								</div>
								<span class="w-24 text-right tabular-nums {m.putAside < 0 ? 'text-red-700' : ''}"
									>{formatCents(m.putAside)}</span
								>
								{#if e.targetCents}<span
										class="w-4 text-xs {onTarget ? 'text-emerald-700' : 'text-slate-400'}"
										>{onTarget ? '✓' : '·'}</span
									>{/if}
							</div>
						</td>
						<td class="text-right text-slate-600 tabular-nums">{cell(m.inFromOwn)}</td>
						<td class="text-right text-slate-600 tabular-nums">{cell(m.outToOwn)}</td>
						<td class="text-right tabular-nums {m.spent < 0 ? 'text-amber-700' : 'text-slate-400'}"
							>{cell(m.spent)}</td
						>
						<td class="text-right text-slate-500 tabular-nums"
							>{m.balance === null ? '–' : formatCents(m.balance)}</td
						>
					</tr>
				{/each}
			</tbody>
		</table>
		<p class="mt-2 text-xs text-slate-400">
			Put aside = in from your other accounts − out to them. Interest and other income: {formatCents(
				e.months.reduce((s, m) => s + m.income, 0)
			)}.
		</p>
	</section>
{/snippet}

{#snippet flowCard(e: Envelope, note: string)}
	<section class="rounded-xl border border-slate-200 bg-white p-5">
		<div class="mb-1 flex items-baseline justify-between gap-4">
			<h2 class="font-semibold">
				{e.name} <span class="font-normal text-slate-500">· {data.roleLabels[e.role]}</span>
			</h2>
			{#if e.months.at(-1)?.balance !== null}<span class="tabular-nums"
					>{formatCents(e.months.at(-1)?.balance)}</span
				>{/if}
		</div>
		<p class="mb-4 text-sm text-slate-500">{note}</p>
		<table class="w-full text-sm">
			<thead class="text-left text-xs text-slate-500">
				<tr
					><th class="py-1">Month</th><th class="text-right">Income</th><th class="text-right"
						>Spent</th
					><th class="text-right">To your accounts</th><th class="text-right">From your accounts</th
					><th class="text-right">Balance</th></tr
				>
			</thead>
			<tbody>
				{#each [...e.months].reverse() as m (m.month)}
					<tr class="border-t border-slate-100">
						<td class="py-1.5">{monthName(m.month)}</td>
						<td class="text-right text-emerald-700 tabular-nums">{cell(m.income)}</td>
						<td class="text-right text-red-700 tabular-nums">{cell(m.spent)}</td>
						<td class="text-right text-slate-600 tabular-nums">{cell(m.outToOwn)}</td>
						<td class="text-right text-slate-600 tabular-nums">{cell(m.inFromOwn)}</td>
						<td class="text-right text-slate-500 tabular-nums"
							>{m.balance === null ? '–' : formatCents(m.balance)}</td
						>
					</tr>
				{/each}
			</tbody>
		</table>
	</section>
{/snippet}

<div class="space-y-6">
	{#each savings as e (e.id)}{@render savingsCard(e)}{/each}
	{#each main as e (e.id)}{@render flowCard(
			e,
			'Income comes in here; daily spending and what you set aside go out.'
		)}{/each}
	{#each other as e (e.id)}{@render flowCard(e, 'No role set.')}{/each}
	{#each business as e (e.id)}{@render flowCard(
			e,
			'Business: not counted in your personal income, spending or savings rate. Money to or from your personal accounts counts as real income or spending.'
		)}{/each}
</div>
