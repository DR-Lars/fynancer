<script lang="ts">
	import type { ActionData } from './$types';

	let { form }: { form: ActionData } = $props();
</script>

<svelte:head><title>Log in · Fynancer</title></svelte:head>

<div class="mx-auto mt-24 max-w-sm rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
	<h1 class="mb-6 text-2xl font-semibold">Fynancer</h1>
	<form method="POST" action="?/login" class="space-y-4">
		<label class="block">
			<span class="text-sm text-slate-600">Password</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input
				type="password"
				name="password"
				required
				autofocus
				autocomplete="current-password"
				class="mt-1 block w-full rounded-md border-slate-300"
			/>
		</label>
		{#if form?.error}
			<p class="text-sm text-red-600">{form.error}</p>
		{/if}
		<button class="w-full rounded-md bg-slate-900 px-4 py-2 text-white hover:bg-slate-700">
			Log in
		</button>
	</form>
</div>
