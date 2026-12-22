<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const when = (d: Date | string | null) =>
		d ? new Date(d).toLocaleString('nl-BE', { dateStyle: 'short', timeStyle: 'short' }) : '—';
	const day = (d: Date | string | null) =>
		d ? new Date(d).toLocaleDateString('nl-BE', { dateStyle: 'medium' }) : '—';
	const daysLeft = (d: Date | string | null) =>
		d ? Math.floor((new Date(d).getTime() - new Date(data.now).getTime()) / 86_400_000) : null;

	const connected = $derived(page.url.searchParams.get('connected'));
	const rows = $derived(page.url.searchParams.get('rows'));
	const urlError = $derived(page.url.searchParams.get('error'));
	let busy = $state<number | null>(null);
</script>

<svelte:head><title>Bank sync · Fynancer</title></svelte:head>

<h1 class="mb-2 text-2xl font-semibold">Bank sync</h1>
<p class="mb-6 max-w-3xl text-sm text-slate-500">
	Fynancer fetches new transactions from your banks once a day through Enable Banking (PSD2,
	read-only). Synced rows go through the same duplicate check as imported files, and a payment
	already imported from an export is recognised, so you can mix both. Banks give access for at most
	about 180 days; you get an alert (and an email, when alert emails are on) {data.warnDays} days before
	it ends.
</p>

{#if connected && !form}
	<div class="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 ring-1 ring-emerald-200">
		Bank connected.{#if rows !== null}
			{rows} new transaction{rows === '1' ? '' : 's'} fetched.{/if}
	</div>
{/if}
{#if (urlError && !form) || (form && 'error' in form)}
	<div class="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
		{form && 'error' in form ? form.error : urlError}
	</div>
{/if}
{#if form && 'synced' in form}
	<div class="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 ring-1 ring-emerald-200">
		Synced: {form.fetched} fetched, {form.inserted} new.
	</div>
{/if}

{#if !data.configured}
	<section class="max-w-3xl rounded-xl border border-slate-200 bg-white p-5 text-sm">
		<h2 class="mb-2 font-semibold">Set up Enable Banking</h2>
		{#if data.configError}<p class="mb-3 text-red-700">{data.configError}</p>{/if}
		<ol class="list-decimal space-y-2 pl-5 text-slate-700">
			<li>
				Make a free account at <a
					class="underline"
					href="https://enablebanking.com/"
					target="_blank"
					rel="noreferrer">enablebanking.com</a
				> and open the Control Panel.
			</li>
			<li>
				Register a <strong>production</strong> application. Let it generate the private key and keep
				the downloaded <code>.pem</code> file. Add this redirect URL:
				<code class="rounded bg-slate-100 px-1">{data.redirectUrl ?? 'ORIGIN/sync/callback'}</code>.
			</li>
			<li>
				In the Control Panel, link your own accounts to the application (this activates it in
				restricted mode, for personal use).
			</li>
			<li>
				Set <code>ENABLE_BANKING_APP_ID</code> and either <code>ENABLE_BANKING_KEY_FILE</code> (path
				to the .pem) or <code>ENABLE_BANKING_PRIVATE_KEY</code>, plus <code>ORIGIN</code>, and
				restart Fynancer.
			</li>
		</ol>
	</section>
{:else}
	<div class="grid gap-6 lg:grid-cols-3">
		<section class="space-y-4 lg:col-span-2">
			{#each data.connections as c (c.id)}
				{@const left = daysLeft(c.validUntil)}
				<article class="rounded-xl border border-slate-200 bg-white p-4 text-sm">
					<div class="flex flex-wrap items-start justify-between gap-2">
						<div>
							<h2 class="font-semibold">{c.aspspName}</h2>
							<p class="text-xs text-slate-500">
								{#if c.status === 'active'}
									Access until {day(c.validUntil)}
									{#if left !== null}<span
											class={left <= 3
												? 'font-medium text-red-700'
												: left <= data.warnDays
													? 'font-medium text-amber-700'
													: ''}>({left} day{left === 1 ? '' : 's'} left)</span
										>{/if}
									· last sync {when(c.lastSyncAt)}
								{:else}
									<span class="font-medium text-red-700">Stopped: access has ended</span>
								{/if}
							</p>
						</div>
						<div class="flex gap-2">
							{#if c.status === 'active'}
								<form
									method="POST"
									action="?/sync"
									use:enhance={() => {
										busy = c.id;
										return async ({ update }) => {
											await update();
											busy = null;
										};
									}}
								>
									<input type="hidden" name="id" value={c.id} />
									<button
										class="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50"
										disabled={busy === c.id}>{busy === c.id ? 'Syncing…' : 'Sync now'}</button
									>
								</form>
							{/if}
							<form method="POST" action="?/connect">
								<input type="hidden" name="aspsp" value="{c.aspspName}|{c.aspspCountry}" />
								<button
									class="rounded-md px-3 py-1.5 {c.status !== 'active' ||
									(left !== null && left <= data.warnDays)
										? 'bg-slate-900 text-white'
										: 'border border-slate-300 hover:bg-slate-50'}">Renew access</button
								>
							</form>
							<form
								method="POST"
								action="?/remove"
								use:enhance={({ cancel }) => {
									if (!confirm(`Stop syncing ${c.aspspName}? Imported transactions stay.`))
										cancel();
								}}
							>
								<input type="hidden" name="id" value={c.id} />
								<button class="rounded-md px-2 py-1.5 text-slate-500 hover:text-red-700"
									>Remove</button
								>
							</form>
						</div>
					</div>
					{#if c.lastError}
						<p class="mt-2 text-xs text-red-700">{c.lastError}</p>
					{/if}
					<ul class="mt-3 divide-y divide-slate-100 border-t border-slate-100">
						{#each c.accounts as a (a.id)}
							<li class="flex flex-wrap justify-between gap-2 py-2">
								<a href="/accounts" class="hover:underline">{a.accountName}</a>
								<span class="text-xs text-slate-500">
									{a.iban ?? 'no IBAN'} · synced up to {a.syncedUntil ?? '—'}
								</span>
							</li>
						{:else}
							<li class="py-2 text-xs text-slate-500">The bank shared no accounts.</li>
						{/each}
					</ul>
				</article>
			{:else}
				<div
					class="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500"
				>
					No banks connected yet.
				</div>
			{/each}
		</section>

		<aside>
			<form
				method="POST"
				action="?/connect"
				class="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm"
			>
				<h2 class="font-semibold">Connect a bank</h2>
				{#if data.aspspError}
					<p class="text-red-700">{data.aspspError}</p>
				{:else}
					<label class="block">
						<span class="block text-xs text-slate-500">Bank ({data.country})</span>
						<select name="aspsp" class="w-full rounded-md border-slate-300 text-sm" required>
							{#each data.aspsps as a (a.name)}
								<option value="{a.name}|{a.country}"
									>{a.name}{a.days ? ` · ${a.days} days` : ''}</option
								>
							{/each}
						</select>
					</label>
					<button class="w-full rounded-md bg-slate-900 px-3 py-2 text-white"
						>Continue to the bank</button
					>
					<p class="text-xs text-slate-500">
						You log in at your bank and choose the accounts to share. Accounts are matched to yours
						by IBAN; unknown ones are added. A bank missing from this list (Keytrade, for now) stays
						on file import.
					</p>
				{/if}
			</form>
		</aside>
	</div>
{/if}
