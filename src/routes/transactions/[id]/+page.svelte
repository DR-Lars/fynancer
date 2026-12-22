<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate, formatIban } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const t = $derived(data.t);

	// Split editor: start from the current split, or two empty lines.
	let parts = $state<{ categoryId: string; amount: string }[]>([]);
	$effect(() => {
		parts =
			data.t.categories.length > 1
				? data.t.categories.map((c) => ({
						categoryId: String(c.id),
						amount: (Math.abs(c.amountCents) / 100).toFixed(2)
					}))
				: [
						{ categoryId: '', amount: '' },
						{ categoryId: '', amount: '' }
					];
	});
	const splitTotal = $derived(
		parts.reduce((s, p) => s + Math.round(Number(p.amount.replace(',', '.') || 0) * 100), 0)
	);
	const remaining = $derived(Math.abs(t.amountCents) - splitTotal);

	const ruleHref = $derived.by(() => {
		const p = new URLSearchParams({ new: '' });
		if (t.counterpartyIban) p.set('iban', t.counterpartyIban);
		else if (t.counterpartyName) p.set('text', t.counterpartyName);
		else if (t.description) p.set('text', t.description.slice(0, 40));
		if (t.transactionType && !t.counterpartyIban) p.set('type', t.transactionType);
		p.set('direction', t.amountCents < 0 ? 'out' : 'in');
		p.set(
			'name',
			t.counterpartyName ??
				formatIban(t.counterpartyIban) ??
				t.description?.slice(0, 30) ??
				'New rule'
		);
		return `/rules?${p}`;
	});
	let shareMode = $state<'percent' | 'fixed'>('percent');
	let sharePerson = $state(data.people[0] ? String(data.people[0].id) : '');
	// A person whose IBAN is this transaction's counterparty: likely a repayment from them.
	const fromPerson = $derived(
		t.counterpartyIban ? data.people.find((p) => p.iban === t.counterpartyIban) : undefined
	);
	let linkAccount = $state('');
	let linkSecurity = $state('');
	const linkTarget = $derived(data.linkTargets.find((a) => String(a.id) === linkAccount));
	const linkedByYou = $derived(!!data.t.transfer?.reason.endsWith('linked by you'));

	const sourceLabel: Record<string, string> = {
		manual: 'set by you',
		rule: 'set by a rule',
		transfer: 'transfer between own accounts',
		similarity: 'suggested',
		llm: 'AI'
	};
</script>

<svelte:head><title>Transaction · Fynancer</title></svelte:head>

<a href="/transactions" class="text-sm text-slate-500 hover:underline">← Transactions</a>

<div class="mt-4 grid gap-6 lg:grid-cols-3">
	<section class="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-2">
		<div class="flex items-start justify-between gap-4">
			<div>
				<h1 class="text-xl font-semibold">
					{t.counterpartyName ??
						formatIban(t.counterpartyIban) ??
						t.transactionType ??
						'Transaction'}
				</h1>
				<p class="text-sm text-slate-500">{t.accountName} · {formatDate(t.bookingDate)}</p>
			</div>
			<p class="text-2xl tabular-nums {t.amountCents < 0 ? 'text-red-700' : 'text-emerald-700'}">
				{formatCents(t.amountCents, t.currency)}
			</p>
		</div>

		{#if t.status === 'rejected'}
			<p class="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-800">
				Refused by the bank{t.statusReason ? `: ${t.statusReason}` : ''}. Not counted anywhere.
			</p>
		{/if}

		<dl class="mt-6 grid grid-cols-[10rem_1fr] gap-y-2 text-sm">
			<dt class="text-slate-500">Description</dt>
			<dd>{t.description ?? '–'}</dd>
			<dt class="text-slate-500">Counterparty</dt>
			<dd>{t.counterpartyName ?? ''} {formatIban(t.counterpartyIban)} {t.counterpartyBic ?? ''}</dd>
			<dt class="text-slate-500">Type</dt>
			<dd>{t.transactionType ?? '–'}</dd>
			<dt class="text-slate-500">Structured reference</dt>
			<dd>{t.structuredReference ?? '–'}</dd>
			<dt class="text-slate-500">Value date</dt>
			<dd>{formatDate(t.valueDate)}</dd>
			<dt class="text-slate-500">Balance after</dt>
			<dd>{formatCents(t.balanceAfterCents, t.currency)}</dd>
			<dt class="text-slate-500">Bank reference</dt>
			<dd>{t.bankReference ?? '–'}</dd>
		</dl>

		{#if t.raw}
			<details class="mt-6 text-sm">
				<summary class="cursor-pointer text-slate-500">Original row from the bank file</summary>
				<dl class="mt-2 grid grid-cols-[14rem_1fr] gap-y-1 text-xs">
					{#each Object.entries(t.raw) as [k, v] (k)}
						<dt class="text-slate-500">{k}</dt>
						<dd class="font-mono">{v || '–'}</dd>
					{/each}
				</dl>
			</details>
		{/if}
	</section>

	{#if t.status === 'booked'}
		<section class="space-y-6">
			<div class="rounded-xl border border-slate-200 bg-white p-6 text-sm">
				<h2 class="mb-3 font-semibold">Category</h2>
				{#if t.transfer}
					<p class="mb-3 rounded-md bg-sky-50 p-2 text-sky-800">
						{t.transfer.status === 'confirmed' ? 'Transfer' : 'Possible transfer'}: {t.transfer
							.reason}.
						<a href="/transfers" class="underline">Review</a>
					</p>
				{/if}
				{#if t.categories.length > 1}
					<ul class="mb-3 space-y-1">
						{#each t.categories as c (c.label)}
							<li class="flex justify-between">
								<span>{c.label}</span><span class="tabular-nums">{formatCents(c.amountCents)}</span>
							</li>
						{/each}
					</ul>
				{/if}
				<form method="POST" action="?/category" use:enhance>
					<select
						name="categoryId"
						class="w-full rounded-md border-slate-300 text-sm"
						onchange={(e) => e.currentTarget.form?.requestSubmit()}
					>
						<option value="auto" selected={!t.categories.length}
							>Automatic (rules / transfers)</option
						>
						{#each data.categories as c (c.id)}
							<option
								value={c.id}
								selected={t.categories.length === 1 && t.categories[0].id === c.id}
								>{c.label}</option
							>
						{/each}
					</select>
				</form>
				{#if t.categories.length}
					<p class="mt-1 text-xs text-slate-400">
						{t.categories.length > 1 ? 'split, set by you' : sourceLabel[t.categories[0].source]}
					</p>
				{:else}
					<p class="mt-1 text-xs text-amber-700">Uncategorised</p>
				{/if}
				<a
					href={ruleHref}
					class="mt-4 inline-block rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50"
				>
					Create rule for transactions like this
				</a>
			</div>

			<div class="rounded-xl border border-slate-200 bg-white p-6 text-sm">
				<h2 class="mb-1 font-semibold">Receipt / invoice</h2>
				{#if data.documents.length}
					<ul class="mb-3 space-y-2">
						{#each data.documents as d (d.id)}
							<li class="flex items-start justify-between gap-2">
								<a
									href="/documents/{d.id}/file"
									target="_blank"
									rel="noopener"
									class="flex items-center gap-2 hover:underline"
								>
									{#if d.mimeType.startsWith('image/') && d.mimeType !== 'image/heic'}
										<img
											src="/documents/{d.id}/file"
											alt=""
											class="h-10 w-8 rounded border border-slate-200 object-cover"
											loading="lazy"
										/>
									{:else}
										<span
											class="flex h-10 w-8 items-center justify-center rounded border border-slate-200 bg-slate-50 text-[10px] text-slate-500"
											>PDF</span
										>
									{/if}
									<span class="break-all">{d.filename}</span>
								</a>
								<span class="flex shrink-0 gap-2 text-xs">
									<form method="POST" action="?/unlinkDocument" use:enhance>
										<input type="hidden" name="id" value={d.id} />
										<button
											class="text-slate-500 hover:underline"
											title="Keep the file, but not on this transaction">Unlink</button
										>
									</form>
									<form
										method="POST"
										action="?/deleteDocument"
										use:enhance
										onsubmit={(e) => {
											if (!confirm(`Delete ${d.filename}?`)) e.preventDefault();
										}}
									>
										<input type="hidden" name="id" value={d.id} />
										<button class="text-red-600 hover:underline">Delete</button>
									</form>
								</span>
							</li>
						{/each}
					</ul>
				{/if}
				<form
					method="POST"
					action="?/attach"
					enctype="multipart/form-data"
					use:enhance
					class="flex flex-wrap items-center gap-2"
				>
					<input
						type="file"
						name="file"
						accept="application/pdf,image/*"
						required
						class="max-w-full text-xs"
					/>
					<select name="kind" class="rounded-md border-slate-300 py-1 text-xs">
						<option value="receipt">Receipt</option>
						<option value="invoice">Invoice</option>
					</select>
					<button class="rounded-md border border-slate-300 px-3 py-1 hover:bg-slate-50"
						>Attach</button
					>
				</form>
				{#if data.waitingDocuments.length}
					<form
						method="POST"
						action="?/linkDocument"
						use:enhance
						class="mt-2 flex flex-wrap items-center gap-2 text-xs"
					>
						<select name="documentId" class="max-w-56 rounded-md border-slate-300 py-1 text-xs">
							{#each data.waitingDocuments as w (w.id)}
								<option value={w.id}
									>{w.filename}{w.amountCents !== null
										? ` · ${formatCents(w.amountCents)}`
										: ''}{w.docDate ? ` · ${formatDate(w.docDate)}` : ''}</option
								>
							{/each}
						</select>
						<button class="text-slate-600 underline">Link an uploaded document</button>
					</form>
				{/if}
				{#if form && 'docError' in form}<p class="mt-2 text-xs text-red-700">
						{form.docError}
					</p>{/if}
			</div>

			<div class="rounded-xl border border-slate-200 bg-white p-6 text-sm">
				<h2 class="mb-1 font-semibold">Tax</h2>
				<p class="mb-3 text-xs text-slate-500">
					Tag it for the tax return (gifts, childcare, …). It then shows up in the
					<a href="/tax?year={t.bookingDate.slice(0, 4)}" class="underline">yearly overview</a>.
				</p>
				{#if data.tagged.length}
					<ul class="mb-3 space-y-2">
						{#each data.tagged as g (g.taxTagId)}
							<li
								class="flex items-start justify-between gap-2 {g.excluded ? 'text-slate-400' : ''}"
							>
								<span>
									<span class={g.excluded ? 'line-through' : 'font-medium'}>{g.name}</span>
									{#if !g.excluded}<span class="tabular-nums">· {formatCents(g.amountCents)}</span
										>{/if}
									<span class="block text-xs text-slate-400">
										{g.excluded
											? 'removed by you, rules leave it alone'
											: g.source === 'rule'
												? `set by rule ${g.ruleName ?? ''}`
												: 'set by you'}
									</span>
								</span>
								<span class="flex shrink-0 gap-2 text-xs">
									{#if g.excluded || g.source !== 'rule'}
										<form method="POST" action="?/resetTag" use:enhance>
											<input type="hidden" name="taxTagId" value={g.taxTagId} />
											<button
												class="text-slate-500 hover:underline"
												title="Forget what you set here; a rule may tag it again"
												>{g.excluded ? 'Undo' : 'Reset'}</button
											>
										</form>
									{/if}
									{#if !g.excluded}
										<form method="POST" action="?/untag" use:enhance>
											<input type="hidden" name="taxTagId" value={g.taxTagId} />
											<button class="text-red-600 hover:underline">Remove</button>
										</form>
									{/if}
								</span>
							</li>
						{/each}
					</ul>
				{/if}
				{#if t.status === 'booked'}
					<form method="POST" action="?/tag" use:enhance class="flex flex-wrap items-end gap-2">
						<label class="grow">
							<span class="block text-xs text-slate-500">Tag</span>
							<select name="taxTagId" class="w-full rounded-md border-slate-300 text-sm">
								{#each data.taxTags as g (g.id)}<option value={g.id}>{g.name}</option>{/each}
							</select>
						</label>
						<label>
							<span class="block text-xs text-slate-500">Amount that counts</span>
							<input
								name="amount"
								inputmode="decimal"
								placeholder={(-t.amountCents / 100).toFixed(2).replace('.', ',')}
								class="w-28 rounded-md border-slate-300 text-sm"
							/>
						</label>
						<button class="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50"
							>Tag</button
						>
					</form>
					<p class="mt-1 text-xs text-slate-400">
						Leave the amount empty to count the whole transaction (a refund counts negative).
					</p>
					{#if form && 'tagError' in form}<p class="mt-1 text-xs text-red-700">
							{form.tagError}
						</p>{/if}
				{/if}
			</div>

			<div class="rounded-xl border border-slate-200 bg-white p-6 text-sm">
				<h2 class="mb-1 font-semibold">Shared costs</h2>
				{#if data.sharing.settlement}
					{@const s = data.sharing.settlement}
					<div
						class="mb-3 flex items-start justify-between gap-2 rounded-md bg-emerald-50 p-2 text-emerald-900"
					>
						<span>
							{s.amountCents > 0 ? 'Repayment from' : 'Repayment to'}
							<a href="/shared/{s.personId}" class="underline">{s.name}</a>
						</span>
						<form method="POST" action="?/unrepayment" use:enhance>
							<input type="hidden" name="id" value={s.id} />
							<button class="text-xs text-red-600 hover:underline">Remove</button>
						</form>
					</div>
				{:else}
					<p class="mb-3 text-xs text-slate-500">
						{t.amountCents < 0
							? 'Paid for someone else too? Their part is what they owe you.'
							: 'A refund that is partly someone else’s, or a repayment from someone.'}
						<a href="/shared" class="underline">Overview</a>
					</p>
					{#if t.myAmountCents !== t.amountCents}
						<p class="mb-2 text-xs text-violet-700">
							Counts for you: {formatCents(t.myAmountCents)} of {formatCents(t.amountCents)}.
						</p>
					{/if}
					{#if data.sharing.shares.length}
						<ul class="mb-3 space-y-1">
							{#each data.sharing.shares as sh (sh.id)}
								<li class="flex items-start justify-between gap-2">
									<span>
										<a href="/shared/{sh.personId}" class="font-medium hover:underline">{sh.name}</a
										>
										{sh.amountCents > 0 ? 'owes you' : 'you owe'}
										<span class="tabular-nums">{formatCents(Math.abs(sh.amountCents))}</span
										>{#if sh.percent}{' '}<span class="text-xs text-slate-400"
												>({sh.percent} %)</span
											>{/if}
									</span>
									<form method="POST" action="?/unshare" use:enhance>
										<input type="hidden" name="id" value={sh.id} />
										<button class="text-xs text-red-600 hover:underline">Remove</button>
									</form>
								</li>
							{/each}
						</ul>
					{/if}
					{#if t.status === 'booked'}
						<form method="POST" action="?/share" use:enhance class="space-y-2">
							<div class="flex flex-wrap items-end gap-2">
								<label class="grow">
									<span class="block text-xs text-slate-500">With</span>
									<select
										name="personId"
										bind:value={sharePerson}
										class="w-full rounded-md border-slate-300 text-sm"
									>
										{#each data.people as p (p.id)}<option value={String(p.id)}>{p.name}</option
											>{/each}
										<option value="">New person…</option>
									</select>
								</label>
								{#if sharePerson === ''}
									<label class="grow">
										<span class="block text-xs text-slate-500">Name</span>
										<input name="newPerson" class="w-full rounded-md border-slate-300 text-sm" />
									</label>
								{/if}
							</div>
							<div class="flex flex-wrap items-end gap-2">
								<label>
									<span class="block text-xs text-slate-500">Their part</span>
									<select
										name="mode"
										bind:value={shareMode}
										class="rounded-md border-slate-300 text-sm"
									>
										<option value="percent">%</option>
										<option value="fixed">€</option>
									</select>
								</label>
								<input
									name="value"
									inputmode="decimal"
									placeholder={shareMode === 'percent' ? '50' : '0,00'}
									class="w-24 rounded-md border-slate-300 text-sm"
								/>
								<button class="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50"
									>Share</button
								>
							</div>
						</form>
						{#if !data.sharing.shares.length && data.people.length}
							<form
								method="POST"
								action="?/repayment"
								use:enhance
								class="mt-3 flex items-center gap-2"
							>
								<input type="hidden" name="personId" value={fromPerson?.id ?? sharePerson} />
								<button
									class="text-xs text-slate-600 underline disabled:opacity-40"
									disabled={!fromPerson && !sharePerson}
								>
									Record as repayment {t.amountCents > 0 ? 'from' : 'to'}
									{fromPerson?.name ??
										data.people.find((p) => String(p.id) === sharePerson)?.name ??
										'…'}
								</button>
							</form>
						{/if}
					{/if}
				{/if}
				{#if form && 'shareError' in form}<p class="mt-2 text-xs text-red-700">
						{form.shareError}
					</p>{/if}
			</div>

			<div class="rounded-xl border border-slate-200 bg-white p-6 text-sm">
				<h2 class="mb-1 font-semibold">Link to one of your accounts</h2>
				<p class="mb-3 text-xs text-slate-500">
					For money into (or out of) an account that isn't imported, like your portfolio or pension
					savings. It becomes a transfer, so it isn't spending, and it adds to that account's value.
				</p>
				{#if linkedByYou}
					<p class="mb-2 rounded-md bg-sky-50 p-2 text-sky-800">
						{t.transfer?.reason.replace(': linked by you', '')}
						{#if data.trade}<span class="block text-xs"
								>{data.trade.type}: {data.trade.name}{Number(data.trade.quantity)
									? ` · ${Number(data.trade.quantity)} units`
									: ''}</span
							>{/if}
					</p>
					<form method="POST" action="?/unlink" use:enhance>
						<button class="text-xs text-red-600 hover:underline">Remove link</button>
					</form>
				{:else}
					<form method="POST" action="?/link" use:enhance class="space-y-2">
						<select
							name="accountId"
							bind:value={linkAccount}
							required
							class="w-full rounded-md border-slate-300 text-sm"
						>
							<option value="">Account…</option>
							{#each data.linkTargets as a (a.id)}<option value={String(a.id)}
									>{a.name} ({a.type})</option
								>{/each}
						</select>
						{#if linkTarget?.type === 'investment'}
							<select
								name="security"
								bind:value={linkSecurity}
								class="w-full rounded-md border-slate-300 text-sm"
							>
								<option value="">Fund (optional)…</option>
								{#each data.securities as f (f.id)}<option value={String(f.id)}>{f.name}</option
									>{/each}
								<option value="new">+ Other fund…</option>
							</select>
							{#if linkSecurity === 'new'}
								<input
									name="fundName"
									required
									placeholder="Fund name"
									class="w-full rounded-md border-slate-300 text-sm"
								/>
								<input
									name="symbol"
									required
									placeholder="Symbol / ISIN"
									class="w-full rounded-md border-slate-300 text-sm"
								/>
							{/if}
							{#if linkSecurity}
								<input
									name="quantity"
									inputmode="decimal"
									placeholder="Units (optional)"
									class="w-full rounded-md border-slate-300 text-sm"
								/>
							{/if}
						{/if}
						{#if form && 'linkError' in form}<p class="text-red-700">{form.linkError}</p>{/if}
						<button
							disabled={!linkAccount}
							class="rounded-md bg-slate-900 px-3 py-1.5 text-white disabled:opacity-40"
							>Link</button
						>
					</form>
				{/if}
			</div>

			<form
				method="POST"
				action="?/split"
				use:enhance={() =>
					({ update }) =>
						update({ reset: false })}
				class="rounded-xl border border-slate-200 bg-white p-6 text-sm"
			>
				<h2 class="mb-3 font-semibold">Split over categories</h2>
				{#each parts as p, i (i)}
					<div class="mb-2 flex gap-2">
						<select
							name="splitCategory"
							bind:value={p.categoryId}
							class="min-w-0 grow rounded-md border-slate-300 text-sm"
						>
							<option value="">Category…</option>
							{#each data.categories as c (c.id)}<option value={String(c.id)}>{c.label}</option
								>{/each}
						</select>
						<input
							name="splitAmount"
							bind:value={p.amount}
							inputmode="decimal"
							placeholder="0,00"
							class="w-24 shrink-0 rounded-md border-slate-300 text-right text-sm"
						/>
					</div>
				{/each}
				<div class="flex items-center justify-between">
					<button
						type="button"
						onclick={() => parts.push({ categoryId: '', amount: '' })}
						class="text-slate-600 hover:underline">+ Line</button
					>
					<span class="tabular-nums {remaining === 0 ? 'text-emerald-700' : 'text-amber-700'}">
						{remaining === 0 ? 'Adds up' : `${formatCents(remaining)} left`}
					</span>
				</div>
				{#if form && 'error' in form}<p class="mt-2 text-red-700">{form.error}</p>{/if}
				<button
					disabled={remaining !== 0}
					class="mt-3 rounded-md bg-slate-900 px-3 py-1.5 text-white disabled:opacity-40"
					>Save split</button
				>
			</form>
		</section>
	{/if}
</div>
