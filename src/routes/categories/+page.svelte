<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const top = $derived(data.categories.filter((c) => c.parentId === null));
	const childrenOf = (id: number) => data.categories.filter((c) => c.parentId === id);
	const kindColor: Record<string, string> = {
		income: 'bg-emerald-100 text-emerald-800',
		expense: 'bg-slate-100 text-slate-700',
		transfer: 'bg-sky-100 text-sky-800'
	};
	const keep =
		() =>
		async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) =>
			update({ reset: false });
	const confirmDelete = (e: SubmitEvent, name: string, n: number) => {
		const msg = n
			? `Delete "${name}"? ${n} transactions become uncategorised (rules using it are deleted too).`
			: `Delete "${name}"?`;
		if (!confirm(msg)) e.preventDefault();
	};
</script>

<svelte:head><title>Categories · Fynancer</title></svelte:head>

<h1 class="mb-2 text-2xl font-semibold">Categories</h1>
<p class="mb-6 text-sm text-slate-500">
	Subcategories share the kind of their parent. <em>Transfer</em> categories never count as income or
	spending.
</p>

{#if form && 'error' in form}
	<p class="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-700">{form.error}</p>
{/if}

{#snippet row(c: (typeof data.categories)[number], child: boolean)}
	<div class="flex items-center gap-2 py-1 {child ? 'pl-6' : ''}">
		<form method="POST" action="?/rename" use:enhance={keep} class="flex grow items-center gap-2">
			<input type="hidden" name="id" value={c.id} />
			<input
				name="name"
				value={c.name}
				class="w-64 rounded-md border-transparent text-sm hover:border-slate-300 focus:border-slate-400 {child
					? ''
					: 'font-medium'}"
				onchange={(e) => e.currentTarget.form?.requestSubmit()}
			/>
			{#if !child}<span class="rounded px-1.5 py-0.5 text-xs {kindColor[c.kind]}">{c.kind}</span
				>{/if}
			<a href="/transactions?category={c.id}" class="text-xs text-slate-400 hover:underline"
				>{c.transactionCount} transactions</a
			>
			{#if c.ruleCount}<span class="text-xs text-slate-400">· {c.ruleCount} rules</span>{/if}
		</form>
		{#if !c.systemKey}
			<form
				method="POST"
				action="?/delete"
				use:enhance
				onsubmit={(e) => confirmDelete(e, c.name, c.transactionCount)}
			>
				<input type="hidden" name="id" value={c.id} />
				<button class="text-xs text-red-600 hover:underline">Delete</button>
			</form>
		{:else}
			<span class="text-xs text-slate-400">built-in</span>
		{/if}
	</div>
{/snippet}

<div class="grid gap-4 md:grid-cols-2">
	{#each top as parent (parent.id)}
		<section class="rounded-xl border border-slate-200 bg-white p-4 text-sm">
			{@render row(parent, false)}
			{#each childrenOf(parent.id) as c (c.id)}
				{@render row(c, true)}
			{/each}
			<form method="POST" action="?/create" use:enhance class="mt-2 flex gap-2 pl-6">
				<input type="hidden" name="parentId" value={parent.id} />
				<input
					name="name"
					required
					placeholder="New subcategory"
					class="w-52 rounded-md border-slate-200 text-sm"
				/>
				<button class="text-xs text-slate-600 hover:underline">Add</button>
			</form>
		</section>
	{/each}
	<section class="rounded-xl border border-dashed border-slate-300 p-4 text-sm">
		<h2 class="mb-2 font-medium">New main category</h2>
		<form method="POST" action="?/create" use:enhance class="flex flex-wrap gap-2">
			<input name="name" required placeholder="Name" class="rounded-md border-slate-300 text-sm" />
			<select name="kind" class="rounded-md border-slate-300 text-sm">
				<option value="expense">expense</option>
				<option value="income">income</option>
				<option value="transfer">transfer</option>
			</select>
			<button class="rounded-md bg-slate-900 px-3 py-2 text-white">Add</button>
		</form>
	</section>
</div>
