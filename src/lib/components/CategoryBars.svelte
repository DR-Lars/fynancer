<script lang="ts">
	import { formatCents } from '$lib/format';

	interface Item {
		categoryId: number | null;
		name: string;
		cents: number;
	}
	let { items, hrefFor }: { items: Item[]; hrefFor: (item: Item) => string } = $props();

	const max = $derived(Math.max(1, ...items.map((i) => i.cents)));
	const total = $derived(items.reduce((s, i) => s + i.cents, 0));
</script>

{#if items.length === 0}
	<p class="text-sm text-slate-500">No spending in this period.</p>
{:else}
	<ul class="space-y-1.5 text-sm">
		{#each items as item (item.name)}
			<li>
				<a
					href={hrefFor(item)}
					class="group grid grid-cols-[10rem_1fr_6.5rem] items-center gap-3 rounded px-1 py-0.5 hover:bg-slate-50"
					title="{item.name}: {formatCents(item.cents)} ({Math.round((item.cents / total) * 100)}%)"
				>
					<span class="truncate {item.categoryId === null ? 'text-amber-700' : ''}"
						>{item.name}</span
					>
					<span class="h-3 rounded-r bg-slate-100">
						<span
							class="block h-3 rounded-r-[4px] {item.categoryId === null ? 'bar-uncat' : 'bar'}"
							style="width: {Math.max(0.5, (item.cents / max) * 100)}%"
						></span>
					</span>
					<span class="text-right text-slate-700 tabular-nums">
						{formatCents(item.cents)}
						<span class="text-xs text-slate-400">{Math.round((item.cents / total) * 100)}%</span>
					</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.bar {
		background: #f47230;
	}
	/* Uncategorised: same hue, hatched, so it reads as "not yet sorted" without colour alone. */
	.bar-uncat {
		background: repeating-linear-gradient(45deg, #f47230 0 3px, #fbd0b9 3px 6px);
	}
</style>
