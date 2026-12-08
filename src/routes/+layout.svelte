<script lang="ts">
	import '../app.css';
	import favicon from '$lib/assets/favicon.svg';
	import { page } from '$app/state';

	let { data, children } = $props();

	const links = [
		{ href: '/dashboard', label: 'Dashboard' },
		{ href: '/transactions', label: 'Transactions' },
		{ href: '/review', label: 'Review' },
		{ href: '/budgets', label: 'Budgets' },
		{ href: '/envelopes', label: 'Envelopes' },
		{ href: '/recurring', label: 'Recurring' },
		{ href: '/forecast', label: 'Forecast' },
		{ href: '/net-worth', label: 'Net worth' },
		{ href: '/transfers', label: 'Transfers' },
		{ href: '/categories', label: 'Categories' },
		{ href: '/rules', label: 'Rules' },
		{ href: '/accounts', label: 'Accounts' },
		{ href: '/import', label: 'Import' }
	];
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<div class="min-h-screen bg-slate-50 text-slate-900">
	{#if data.authenticated && page.url.pathname !== '/login'}
		<header class="border-b border-slate-200 bg-white">
			<nav class="mx-auto flex max-w-7xl items-center gap-6 px-6 py-3">
				<a href="/" class="text-lg font-semibold">Fynancer</a>
				{#each links as link (link.href)}
					<a
						href={link.href}
						class="text-sm {page.url.pathname.startsWith(link.href)
							? 'font-medium text-slate-900'
							: 'text-slate-500 hover:text-slate-900'}">{link.label}</a
					>
				{/each}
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
