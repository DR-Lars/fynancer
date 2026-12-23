<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const monthLabel = (ym: string) =>
		new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-GB', {
			month: 'long',
			year: 'numeric',
			timeZone: 'UTC'
		});
	const when = (d: Date | string) =>
		new Date(d).toLocaleString('nl-BE', { dateStyle: 'short', timeStyle: 'short' });
	const keep =
		() =>
		async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) =>
			update({ reset: false });
</script>

<svelte:head><title>Reports · Fynancer</title></svelte:head>

<h1 class="mb-2 text-2xl font-semibold">Monthly reports</h1>
<p class="mb-6 text-sm text-slate-500">
	On the 1st of each month Fynancer makes the report of the month before: as soon as your imported
	data reaches the end of that month, or on the 15th anyway. Each report keeps the figures as they
	were when it was made; "Make again" updates it after you imported or changed more.
</p>

<div class="grid gap-6 lg:grid-cols-3">
	<section class="lg:col-span-2">
		<form
			method="POST"
			action="?/generate"
			class="mb-4 flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm"
		>
			<label>
				<span class="block text-xs text-slate-500">Month</span>
				<select name="month" class="rounded-md border-slate-300 text-sm">
					{#each data.months as m (m)}<option value={m}>{monthLabel(m)}</option>{/each}
				</select>
			</label>
			<button class="rounded-md bg-slate-900 px-3 py-2 text-white" disabled={!data.months.length}
				>Make report now</button
			>
			{#if form && 'error' in form}<span class="text-red-700">{form.error}</span>{/if}
		</form>

		{#if data.reports.length}
			<ul class="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
				{#each data.reports as r (r.month)}
					<li>
						<a
							href="/reports/{r.month}"
							class="flex flex-wrap items-center justify-between gap-2 p-4 hover:bg-slate-50"
						>
							<span>
								<span class="font-medium">{monthLabel(r.month)}</span>
								{#if !r.complete}<span
										class="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800 ring-1 ring-amber-200"
										>incomplete data</span
									>{/if}
							</span>
							<span class="text-xs text-slate-500">
								{r.automatic ? 'made automatically' : 'made by hand'}
								{when(r.generatedAt)}
								{#if r.emailedAt}· emailed to {r.emailedTo}{:else if r.emailError}<span
										class="text-red-700"
									>
										· email failed</span
									>{/if}
							</span>
						</a>
					</li>
				{/each}
			</ul>
		{:else}
			<div
				class="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500"
			>
				No reports yet. Make one for a month above, or wait for the 1st.
			</div>
		{/if}
	</section>

	<section class="rounded-xl border border-slate-200 bg-white p-4 text-sm">
		<h2 class="mb-1 font-semibold">Email</h2>
		{#if !data.mailReady}
			<p class="mb-3 rounded-md bg-amber-50 p-2 text-xs text-amber-900">
				Email isn't set up yet. Create an API credential for a mail server in Postal and set
				<code>POSTAL_URL</code>, <code>POSTAL_API_KEY</code> and <code>MAIL_FROM</code> (see
				<code>.env.example</code>), then restart.
			</p>
		{:else}
			<p class="mb-3 text-xs text-slate-500">Sent through Postal from {data.mailFrom}.</p>
		{/if}
		<form method="POST" action="?/email" use:enhance={keep} class="space-y-3">
			<label class="block">
				<span class="block text-xs text-slate-500">To</span>
				<input
					name="to"
					type="text"
					value={data.email.to}
					placeholder="you@example.com"
					class="w-full rounded-md border-slate-300 text-sm"
				/>
			</label>
			<label class="flex items-center gap-2">
				<input
					type="checkbox"
					name="reportEnabled"
					checked={data.email.reportEnabled}
					class="rounded border-slate-300"
				/>
				Email the monthly report
			</label>
			<label class="flex items-start gap-2">
				<input
					type="checkbox"
					name="alertsEnabled"
					checked={data.email.alertsEnabled}
					class="mt-0.5 rounded border-slate-300"
				/>
				<span
					>Email new critical and warning alerts
					<span class="block text-xs text-slate-400"
						>checked every hour, one email for all new ones; only alerts from after you switch this
						on</span
					></span
				>
			</label>
			{#if data.aiModel}
				<label class="flex items-center gap-2">
					<span>AI summary in</span>
					<select name="summaryLanguage" class="rounded-md border-slate-300 py-1 text-sm">
						<option value="en" selected={data.email.summaryLanguage === 'en'}>English</option>
						<option value="nl" selected={data.email.summaryLanguage === 'nl'}>Dutch</option>
					</select>
					<span class="text-xs text-slate-400">written by {data.aiModel} with each new report</span>
				</label>
			{:else}
				<input type="hidden" name="summaryLanguage" value={data.email.summaryLanguage} />
			{/if}
			<div class="flex items-center gap-3">
				<button class="rounded-md bg-slate-900 px-3 py-1.5 text-white">Save</button>
				{#if form && 'emailSaved' in form}<span class="text-xs text-emerald-700">Saved.</span>{/if}
			</div>
		</form>
		<form method="POST" action="?/test" use:enhance={keep} class="mt-3">
			<button
				class="text-xs text-slate-600 underline disabled:opacity-40"
				disabled={!data.mailReady || !data.email.to}>Send a test email</button
			>
			{#if form && 'testSent' in form}<span class="ml-2 text-xs text-emerald-700"
					>Sent to {form.testSent}.</span
				>{/if}
			{#if form && 'mailError' in form}<p class="mt-1 text-xs text-red-700">
					{form.mailError}
				</p>{/if}
		</form>
	</section>
</div>
