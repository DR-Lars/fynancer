<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate, formatIban } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	type Item = (typeof data.suggested)[number];
	const keep =
		() =>
		async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) =>
			update({ reset: false });
	const pct = (x: number) => `${Math.round(x * 100)}%`;
	let aiBusy = $state(false);
</script>

<svelte:head><title>Review · Fynancer</title></svelte:head>

<h1 class="mb-2 text-2xl font-semibold">Review</h1>
<p class="mb-6 text-sm text-slate-500">
	Suggestions learned from the transactions you categorised yourself. From {pct(
		data.thresholds.auto
	)} confidence a category is applied automatically (listed below so you can check); from {pct(
		data.thresholds.suggest
	)} it's suggested here. Every choice you make here teaches the next suggestions.
</p>

{#if data.ai.chat || data.ai.embed}
	<form
		method="POST"
		action="?/ai"
		use:enhance={() => {
			aiBusy = true;
			return async ({ update }) => {
				await update();
				aiBusy = false;
			};
		}}
		class="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-sm"
	>
		<span class="text-slate-600">
			Local AI: {[
				data.ai.embed && `embeddings with ${data.ai.embed}`,
				data.ai.chat && `suggestions from ${data.ai.chat}`
			]
				.filter(Boolean)
				.join(', ')}. Runs every hour by itself; AI suggestions are never applied without you.
		</span>
		<button
			class="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50"
			disabled={aiBusy}>{aiBusy ? 'Working…' : 'Run now'}</button
		>
		{#if form && 'ai' in form && form.ai}
			<span class="text-emerald-700"
				>{form.ai.embedded} embedded, {form.ai.suggested} new AI suggestions.</span
			>
		{/if}
		{#if form && 'error' in form}<span class="text-red-700">{form.error}</span>{/if}
	</form>
{/if}

{#if form && 'accepted' in form}
	<p class="mb-4 rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">
		{form.accepted} transaction(s) categorised.
	</p>
{/if}

{#snippet row(t: Item)}
	<tr class="border-t border-slate-100 align-top">
		<td class="p-2 whitespace-nowrap"
			><a href="/transactions/{t.id}" class="hover:underline">{formatDate(t.bookingDate)}</a></td
		>
		<td class="py-2">
			{t.counterpartyName ?? formatIban(t.counterpartyIban) ?? t.transactionType ?? ''}
			<span class="block text-xs text-slate-400"
				>{data.accountNames[t.accountId]}{t.description ? ` · ${t.description}` : ''}</span
			>
		</td>
		<td
			class="py-2 text-right whitespace-nowrap tabular-nums {t.amountCents < 0
				? 'text-red-700'
				: 'text-emerald-700'}"
		>
			{formatCents(t.amountCents, t.currency)}
		</td>
		<td class="py-2 pl-4">
			{#if t.suggestion}
				<span class="font-medium">{t.suggestion.label}</span>
				<span class="ml-1 text-xs text-slate-400">{pct(t.suggestion.confidence)}</span>
				<span class="block text-xs text-slate-400">{t.suggestion.basis}</span>
			{/if}
		</td>
		<td class="p-2 text-right whitespace-nowrap">
			{#if t.suggestion}
				<form method="POST" action="?/accept" use:enhance={keep} class="inline">
					<input type="hidden" name="pair" value="{t.id}:{t.suggestion.categoryId}" />
					<button class="rounded-md bg-slate-900 px-2 py-1 text-xs text-white"
						>{t.applied ? 'Correct' : 'Accept'}</button
					>
				</form>
			{/if}
			<form method="POST" action="?/set" use:enhance={keep} class="ml-1 inline">
				<input type="hidden" name="id" value={t.id} />
				<select
					name="categoryId"
					class="max-w-44 rounded-md border-slate-200 py-1 text-xs"
					onchange={(e) => e.currentTarget.form?.requestSubmit()}
				>
					<option value="">Other…</option>
					{#each data.categories as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
				</select>
			</form>
		</td>
	</tr>
{/snippet}

<section class="mb-8">
	<div class="mb-2 flex items-center justify-between">
		<h2 class="text-lg font-semibold">Suggestions ({data.suggested.length})</h2>
		{#if data.suggested.length > 1}
			<form method="POST" action="?/accept" use:enhance={keep}>
				{#each data.suggested as t (t.id)}<input
						type="hidden"
						name="pair"
						value="{t.id}:{t.suggestion?.categoryId}"
					/>{/each}
				<button
					class="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50"
					>Accept all</button
				>
			</form>
		{/if}
	</div>
	{#if data.suggested.length}
		<table class="w-full rounded-xl bg-white text-sm">
			<tbody
				>{#each data.suggested as t (t.id)}{@render row(t)}{/each}</tbody
			>
		</table>
	{:else}
		<p class="text-sm text-slate-500">
			No suggestions right now. Categorise a few transactions yourself (or accept suggestions) and
			similar ones will show up here.
		</p>
	{/if}
	{#if data.withoutSuggestion}
		<p class="mt-2 text-xs text-slate-400">
			{data.withoutSuggestion} uncategorised transactions don't look like anything you categorised yet:
			<a href="/transactions?category=none" class="underline"
				>categorise them on the transactions page</a
			>.
		</p>
	{/if}
</section>

<section>
	<h2 class="mb-2 text-lg font-semibold">Applied automatically ({data.applied.length})</h2>
	{#if data.applied.length}
		<table class="w-full rounded-xl bg-white text-sm">
			<tbody
				>{#each data.applied as t (t.id)}{@render row(t)}{/each}</tbody
			>
		</table>
	{:else}
		<p class="text-sm text-slate-500">Nothing applied automatically yet.</p>
	{/if}
</section>
