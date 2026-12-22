<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatCents, formatDate } from '$lib/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const kinds = {
		receipt: 'Receipt',
		invoice: 'Invoice',
		certificate: 'Certificate',
		other: 'Other'
	};
	const size = (b: number) =>
		b < 1024 * 1024 ? `${Math.round(b / 1024)} kB` : `${(b / 1024 / 1024).toFixed(1)} MB`;
	const euros = (c: number | null) => (c === null ? '' : (c / 100).toFixed(2).replace('.', ','));
	let uploading = $state(false);
	const keep =
		() =>
		async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) =>
			update({ reset: false });
</script>

<svelte:head><title>Documents · Fynancer</title></svelte:head>

<div class="mb-2 flex flex-wrap items-center justify-between gap-3">
	<h1 class="text-2xl font-semibold">Documents</h1>
	<div class="flex gap-4 text-sm">
		{#each [['unlinked', `Waiting (${data.unlinkedCount})`], ['linked', 'Linked'], ['all', 'All']] as [v, label] (v)}
			<a href="?view={v}" class={data.view === v ? 'font-medium' : 'text-slate-500 hover:underline'}
				>{label}</a
			>
		{/each}
	</div>
</div>
<p class="mb-6 text-sm text-slate-500">
	Receipts, invoices and certificates, stored in the database. Fill in the amount and date and the
	matching bank transaction is suggested. You can also attach a document straight on a transaction's
	page. Certificates for the tax return go on the <a href="/tax" class="underline">tax page</a>.
</p>

<form
	method="POST"
	action="?/upload"
	enctype="multipart/form-data"
	use:enhance={() => {
		uploading = true;
		return async ({ update }) => {
			await update();
			uploading = false;
		};
	}}
	class="mb-6 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm sm:grid-cols-6"
>
	<label class="sm:col-span-2">
		<span class="block text-xs text-slate-500">Files (PDF or image, max. 15 MB each)</span>
		<input
			type="file"
			name="file"
			multiple
			required
			accept="application/pdf,image/*"
			class="mt-1 block w-full text-sm"
		/>
	</label>
	<label>
		<span class="block text-xs text-slate-500">Kind</span>
		<select name="kind" class="w-full rounded-md border-slate-300 text-sm">
			{#each Object.entries(kinds) as [k, label] (k)}<option value={k}>{label}</option>{/each}
		</select>
	</label>
	<label>
		<span class="block text-xs text-slate-500">Amount paid €</span>
		<input name="amount" inputmode="decimal" class="w-full rounded-md border-slate-300 text-sm" />
	</label>
	<label>
		<span class="block text-xs text-slate-500">Date on it</span>
		<input type="date" name="docDate" class="w-full rounded-md border-slate-300 text-sm" />
	</label>
	<label>
		<span class="block text-xs text-slate-500">Shop / supplier</span>
		<input name="merchant" class="w-full rounded-md border-slate-300 text-sm" />
	</label>
	<div class="flex items-center gap-3 sm:col-span-6">
		<button class="rounded-md bg-slate-900 px-3 py-1.5 text-white" disabled={uploading}
			>{uploading ? 'Uploading…' : 'Upload'}</button
		>
		<span class="text-xs text-slate-400"
			>With several files at once, fill in amount and date per document afterwards.</span
		>
		{#if form && 'added' in form && form.added}<span class="text-emerald-700"
				>{form.added} uploaded.</span
			>{/if}
		{#if form?.error}<span class="text-red-700">{form.error}</span>{/if}
	</div>
</form>

{#if data.docs.length === 0}
	<div class="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
		{data.view === 'unlinked'
			? 'Nothing waiting: every receipt and invoice is linked to a transaction.'
			: 'No documents yet.'}
	</div>
{:else}
	<ul class="space-y-3">
		{#each data.docs as d (d.id)}
			<li class="rounded-xl border border-slate-200 bg-white p-4 text-sm">
				<div class="flex flex-wrap items-start gap-4">
					<a
						href="/documents/{d.id}/file"
						target="_blank"
						rel="noopener"
						class="flex h-20 w-16 shrink-0 items-center justify-center overflow-hidden rounded border border-slate-200 bg-slate-50 text-xs text-slate-500"
					>
						{#if d.mimeType.startsWith('image/') && d.mimeType !== 'image/heic'}
							<img
								src="/documents/{d.id}/file"
								alt=""
								class="h-full w-full object-cover"
								loading="lazy"
							/>
						{:else}
							{d.mimeType === 'application/pdf' ? 'PDF' : 'Image'}
						{/if}
					</a>
					<div class="min-w-0 flex-1">
						<p class="font-medium">
							<a
								href="/documents/{d.id}/file"
								target="_blank"
								rel="noopener"
								class="hover:underline">{d.filename}</a
							>
							<span class="ml-1 text-xs font-normal text-slate-400"
								>{kinds[d.kind]} · {size(d.sizeBytes)}</span
							>
						</p>
						{#if d.transactionId}
							<p class="mt-1 text-slate-600">
								Linked to <a href="/transactions/{d.transactionId}" class="underline"
									>{formatDate(d.txDate!)} · {formatCents(d.txAmountCents)}{d.txCounterparty
										? ` · ${d.txCounterparty}`
										: ''}</a
								>
							</p>
						{:else if d.taxTagName}
							<p class="mt-1 text-slate-600">Certificate · {d.taxTagName} · {d.taxYear}</p>
						{/if}
						<form
							method="POST"
							action="?/edit"
							use:enhance={keep}
							class="mt-2 flex flex-wrap items-end gap-2"
						>
							<input type="hidden" name="id" value={d.id} />
							<select name="kind" class="rounded-md border-slate-300 py-1 text-xs">
								{#each Object.entries(kinds) as [k, label] (k)}<option
										value={k}
										selected={d.kind === k}>{label}</option
									>{/each}
							</select>
							<input
								name="amount"
								inputmode="decimal"
								placeholder="Amount €"
								value={euros(d.amountCents)}
								class="w-24 rounded-md border-slate-300 py-1 text-xs"
							/>
							<input
								type="date"
								name="docDate"
								value={d.docDate ?? ''}
								class="rounded-md border-slate-300 py-1 text-xs"
							/>
							<input
								name="merchant"
								placeholder="Shop / supplier"
								value={d.merchant ?? ''}
								class="w-40 rounded-md border-slate-300 py-1 text-xs"
							/>
							<input
								name="note"
								placeholder="Note"
								value={d.note ?? ''}
								class="w-40 rounded-md border-slate-300 py-1 text-xs"
							/>
							<button class="rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50"
								>Save</button
							>
						</form>
						{#if d.transactionId === null && d.kind !== 'certificate'}
							{#if d.matches.length}
								<p class="mt-3 text-xs font-medium text-slate-500">Matching transactions</p>
								<ul class="mt-1 space-y-1">
									{#each d.matches as m (m.id)}
										<li class="flex flex-wrap items-center gap-3">
											<a href="/transactions/{m.id}" class="hover:underline"
												>{formatDate(m.bookingDate)}</a
											>
											<span
												class="tabular-nums {m.amountCents < 0
													? 'text-red-700'
													: 'text-emerald-700'}">{formatCents(m.amountCents)}</span
											>
											<span class="text-slate-500"
												>{m.counterpartyName ?? m.description ?? ''} · {m.accountName}</span
											>
											<span class="text-xs text-slate-400"
												>{Math.round(m.score * 100)} % match{m.documents
													? ` · already has ${m.documents}`
													: ''}</span
											>
											<form method="POST" action="?/link" use:enhance={keep}>
												<input type="hidden" name="id" value={d.id} />
												<input type="hidden" name="transactionId" value={m.id} />
												<button
													class="rounded-md border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-50"
													>Link</button
												>
											</form>
										</li>
									{/each}
								</ul>
							{:else}
								<p class="mt-2 text-xs text-slate-400">
									{d.amountCents === null && !d.docDate
										? 'Fill in the amount and date to find the matching transaction.'
										: 'No matching transaction yet (maybe not imported yet). You can also link it from the transaction page.'}
								</p>
							{/if}
						{/if}
					</div>
					<div class="flex shrink-0 flex-col items-end gap-1 text-xs">
						<a href="/documents/{d.id}/file?download" class="text-slate-500 hover:underline"
							>Download</a
						>
						{#if d.transactionId}
							<form method="POST" action="?/unlink" use:enhance={keep}>
								<input type="hidden" name="id" value={d.id} />
								<button class="text-slate-500 hover:underline">Unlink</button>
							</form>
						{/if}
						<form
							method="POST"
							action="?/delete"
							use:enhance={keep}
							onsubmit={(e) => {
								if (!confirm(`Delete ${d.filename}?`)) e.preventDefault();
							}}
						>
							<input type="hidden" name="id" value={d.id} />
							<button class="text-red-600 hover:underline">Delete</button>
						</form>
					</div>
				</div>
			</li>
		{/each}
	</ul>
{/if}
