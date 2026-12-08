<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatDate } from '$lib/format';
	import { ALERT_TYPE_LABELS, type AlertType } from '$lib/alerts';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let typeFilter = $state<string | null>(null);
	const counts = $derived(
		data.alerts.reduce((m, a) => m.set(a.type, (m.get(a.type) ?? 0) + 1), new Map<string, number>())
	);
	const shown = $derived(
		typeFilter ? data.alerts.filter((a) => a.type === typeFilter) : data.alerts
	);
	const newCount = $derived(data.alerts.filter((a) => a.status === 'new').length);

	const label = (t: string) => ALERT_TYPE_LABELS[t as AlertType] ?? t;
	const severity: Record<string, { text: string; icon: string; style: string }> = {
		critical: { text: 'Critical', icon: '⛔', style: 'bg-rose-50 text-rose-800 ring-rose-200' },
		warning: { text: 'Warning', icon: '⚠', style: 'bg-amber-50 text-amber-800 ring-amber-200' },
		info: { text: 'Info', icon: 'ℹ', style: 'bg-sky-50 text-sky-800 ring-sky-200' }
	};
	const euros = (c: number) => (c / 100).toLocaleString('nl-BE', { maximumFractionDigits: 2 });
</script>

<svelte:head><title>Alerts · Fynancer</title></svelte:head>

<div class="mb-2 flex flex-wrap items-center justify-between gap-3">
	<h1 class="text-2xl font-semibold">Alerts</h1>
	<div class="flex items-center gap-4 text-sm">
		<a
			href="?view=open"
			class={data.view === 'open' ? 'font-medium' : 'text-slate-500 hover:underline'}>Open</a
		>
		<a
			href="?view=dismissed"
			class={data.view === 'dismissed' ? 'font-medium' : 'text-slate-500 hover:underline'}
			>Dismissed</a
		>
		{#if data.view === 'open' && newCount > 0}
			<form method="POST" action="?/allSeen" use:enhance>
				<button class="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50">
					Mark all {newCount} as seen
				</button>
			</form>
		{/if}
	</div>
</div>
<p class="mb-6 text-sm text-slate-500">
	Checked after every import and change, over the last {data.settings.lookbackDays} days of your imported
	data. Dismissed alerts stay dismissed; an alert disappears by itself when its reason is gone (e.g.
	you categorised a payment as a transfer).
</p>

{#if counts.size > 1}
	<div class="mb-4 flex flex-wrap gap-2 text-sm">
		<button
			class="rounded-full px-3 py-1 ring-1 {typeFilter === null
				? 'bg-slate-900 text-white ring-slate-900'
				: 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'}"
			onclick={() => (typeFilter = null)}>All {data.alerts.length}</button
		>
		{#each [...counts] as [type, n] (type)}
			<button
				class="rounded-full px-3 py-1 ring-1 {typeFilter === type
					? 'bg-slate-900 text-white ring-slate-900'
					: 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'}"
				onclick={() => (typeFilter = typeFilter === type ? null : type)}>{label(type)} {n}</button
			>
		{/each}
	</div>
{/if}

{#if shown.length === 0}
	<div class="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-500">
		{data.view === 'dismissed' ? 'Nothing dismissed.' : 'No alerts. All quiet.'}
	</div>
{:else}
	<ul class="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
		{#each shown as a (a.id)}
			{@const sev = severity[a.severity]}
			<li class="flex items-start gap-4 p-4 {a.status === 'new' ? '' : 'opacity-75'}">
				<span
					class="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ring-1 {sev.style}"
					title={sev.text}><span aria-hidden="true">{sev.icon}</span>{sev.text}</span
				>
				<div class="min-w-0 flex-1">
					<p class="font-medium">
						{#if a.status === 'new'}<span
								class="mr-1.5 inline-block h-2 w-2 rounded-full bg-sky-600 align-middle"
								title="New"
							></span>{/if}{a.title}
					</p>
					{#if a.detail}<p class="mt-0.5 text-sm text-slate-600">{a.detail}</p>{/if}
					<p class="mt-1 text-xs text-slate-400">
						{label(a.type)} · {formatDate(a.date)}{#if a.accountName}{' '}· {a.accountName}{/if}
					</p>
				</div>
				<div class="flex shrink-0 items-center gap-3 text-sm">
					{#if a.href}
						<a href={a.href} class="text-slate-700 hover:underline">Open</a>
					{/if}
					{#if data.view === 'dismissed'}
						<form method="POST" action="?/restore" use:enhance>
							<input type="hidden" name="id" value={a.id} />
							<button class="text-slate-500 hover:underline">Restore</button>
						</form>
					{:else}
						{#if a.status === 'new'}
							<form method="POST" action="?/seen" use:enhance>
								<input type="hidden" name="id" value={a.id} />
								<button class="text-slate-500 hover:underline">Seen</button>
							</form>
						{/if}
						<form method="POST" action="?/dismiss" use:enhance>
							<input type="hidden" name="id" value={a.id} />
							<button class="text-slate-500 hover:underline">Dismiss</button>
						</form>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
{/if}

<details class="mt-8 rounded-xl border border-slate-200 bg-white p-4">
	<summary class="cursor-pointer text-sm font-medium">Thresholds</summary>
	<form
		method="POST"
		action="?/settings"
		use:enhance={() =>
			async ({ update }) =>
				update({ reset: false })}
		class="mt-4 grid gap-4 text-sm sm:grid-cols-2"
	>
		<label class="block">
			<span class="text-slate-600">Look back over the last … days of data</span>
			<input
				name="lookbackDays"
				inputmode="numeric"
				value={data.settings.lookbackDays}
				class="mt-1 block w-32 rounded-md border border-slate-300 px-2 py-1"
			/>
		</label>
		<label class="block">
			<span class="text-slate-600">Price increase from … %</span>
			<input
				name="priceUpMinPct"
				inputmode="decimal"
				value={data.settings.priceUpMinPct}
				class="mt-1 block w-32 rounded-md border border-slate-300 px-2 py-1"
			/>
		</label>
		<fieldset class="sm:col-span-2">
			<legend class="text-slate-600">Unusually large: more than</legend>
			<div class="mt-1 flex flex-wrap items-center gap-2">
				<input
					name="largeMultiplier"
					inputmode="decimal"
					value={data.settings.largeMultiplier}
					class="w-20 rounded-md border border-slate-300 px-2 py-1"
				/>
				<span>× the usual amount for that counterparty, and at least €</span>
				<input
					name="largeMinExtra"
					inputmode="decimal"
					value={euros(data.settings.largeMinExtraCents)}
					class="w-24 rounded-md border border-slate-300 px-2 py-1"
				/>
				<span>more</span>
			</div>
		</fieldset>
		<label class="block">
			<span class="text-slate-600">New counterparty: first payment from €</span>
			<input
				name="newCounterpartyMin"
				inputmode="decimal"
				value={euros(data.settings.newCounterpartyMinCents)}
				class="mt-1 block w-32 rounded-md border border-slate-300 px-2 py-1"
			/>
		</label>
		<fieldset>
			<legend class="text-slate-600">Possible duplicate: same amount within</legend>
			<div class="mt-1 flex flex-wrap items-center gap-2">
				<input
					name="duplicateDays"
					inputmode="numeric"
					value={data.settings.duplicateDays}
					class="w-16 rounded-md border border-slate-300 px-2 py-1"
				/>
				<span>days, from €</span>
				<input
					name="duplicateMin"
					inputmode="decimal"
					value={euros(data.settings.duplicateMinCents)}
					class="w-24 rounded-md border border-slate-300 px-2 py-1"
				/>
			</div>
		</fieldset>
		<p class="text-xs text-slate-500 sm:col-span-2">
			Always on: refused payments, recurring payments or income that didn't arrive, missing rows in
			a balance chain (KBC), money paid directly from a long-term savings account, savings below
			their monthly target, categories over budget, and pension savings behind the pace for the
			yearly maximum.
		</p>
		<div class="flex items-center gap-3 sm:col-span-2">
			<button class="rounded-md bg-slate-900 px-3 py-1.5 text-white hover:bg-slate-700">Save</button
			>
			{#if form?.settingsError}<span class="text-rose-700">{form.settingsError}</span>{/if}
			{#if form?.settingsSaved}<span class="text-emerald-700">Saved, alerts checked again.</span
				>{/if}
		</div>
	</form>
</details>
