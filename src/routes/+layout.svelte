<script lang="ts">
	import '../app.css';
	import favicon from '$lib/assets/favicon.svg';
	import { page } from '$app/state';

	let { data, children } = $props();

	const links = [
		{ href: '/dashboard', label: 'Dashboard' },
		{ href: '/transactions', label: 'Transactions' },
		{ href: '/alerts', label: 'Alerts' },
		{ href: '/review', label: 'Review' },
		{ href: '/budgets', label: 'Budgets' },
		{ href: '/envelopes', label: 'Envelopes' },
		{ href: '/tax', label: 'Tax' },
		{ href: '/shared', label: 'Shared' },
		{ href: '/documents', label: 'Documents' },
		{ href: '/reports', label: 'Reports' },
		{ href: '/chat', label: 'Chat' },
		{ href: '/recurring', label: 'Recurring' },
		{ href: '/forecast', label: 'Forecast' },
		{ href: '/net-worth', label: 'Net worth' }
	];
	/** Setup pages, behind "More". */
	const more = [
		{ href: '/import', label: 'Import' },
		{ href: '/sync', label: 'Bank sync' },
		{ href: '/accounts', label: 'Accounts' },
		{ href: '/transfers', label: 'Transfers' },
		{ href: '/categories', label: 'Categories' },
		{ href: '/rules', label: 'Rules' }
	];
	const active = (href: string) => page.url.pathname.startsWith(href);
	let moreOpen = $state(false);
	$effect(() => {
		void page.url.pathname;
		moreOpen = false;
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<div class="min-h-screen bg-slate-50 text-slate-900">
	{#if data.authenticated && page.url.pathname !== '/login'}
		<header class="border-b border-slate-200 bg-white print:hidden">
			<nav class="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3">
				<a href="/" class="text-lg font-semibold">Fynancer</a>
				{#each links as link (link.href)}
					<a
						href={link.href}
						class="text-sm whitespace-nowrap {active(link.href)
							? 'font-medium text-slate-900'
							: 'text-slate-500 hover:text-slate-900'}"
						>{link.label}{#if link.href === '/alerts' && data.newAlerts > 0}<span
								class="ml-1 rounded-full bg-rose-600 px-1.5 py-0.5 text-xs font-medium text-white tabular-nums"
								title="{data.newAlerts} new alerts">{data.newAlerts}</span
							>{/if}</a
					>
				{/each}
				<details class="relative" bind:open={moreOpen}>
					<summary
						class="cursor-pointer list-none text-sm whitespace-nowrap {more.some((m) =>
							active(m.href)
						)
							? 'font-medium text-slate-900'
							: 'text-slate-500 hover:text-slate-900'}"
					>
						{more.find((m) => active(m.href))?.label ?? 'More'} ▾
					</summary>
					<div
						class="absolute right-0 z-20 mt-2 w-40 rounded-md border border-slate-200 bg-white py-1 shadow-lg"
					>
						{#each more as link (link.href)}
							<a
								href={link.href}
								class="block px-3 py-1.5 text-sm {active(link.href)
									? 'font-medium text-slate-900'
									: 'text-slate-600 hover:bg-slate-50'}">{link.label}</a
							>
						{/each}
					</div>
				</details>
				{#if data.loginEnabled}
					<form method="POST" action="/login?/logout" class="ml-auto">
						<button class="text-sm text-slate-500 hover:text-slate-900">Log out</button>
					</form>
				{/if}
			</nav>
		</header>
	{/if}
	<main class="mx-auto max-w-7xl px-6 py-8">
		{@render children?.()}
	</main>
</div>
