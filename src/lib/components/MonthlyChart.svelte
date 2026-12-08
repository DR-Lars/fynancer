<script module lang="ts">
	/** Bar with 4px rounded top, square at the baseline. */
	export function barPath(x: number, y: number, w: number, h: number): string {
		if (h <= 0) return '';
		const r = Math.min(4, w / 2, h);
		return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
	}
</script>

<script lang="ts">
	import { formatCents } from '$lib/format';

	interface Month {
		month: string;
		incomeCents: number;
		expenseCents: number;
	}
	let {
		months,
		selected = null,
		hrefFor
	}: { months: Month[]; selected?: string | null; hrefFor: (month: string) => string } = $props();

	const W = 760;
	const H = 260;
	const pad = { top: 16, right: 8, bottom: 28, left: 64 };
	const plotW = W - pad.left - pad.right;
	const plotH = H - pad.top - pad.bottom;

	const max = $derived(Math.max(1, ...months.flatMap((m) => [m.incomeCents, -m.expenseCents])));
	// Round the axis up to a "nice" number of euros.
	const niceMax = $derived.by(() => {
		const euros = max / 100;
		const pow = 10 ** Math.floor(Math.log10(euros));
		const step = [1, 2, 2.5, 5, 10].map((s) => s * pow).find((s) => s * 4 >= euros) ?? 10 * pow;
		return step * 4 * 100;
	});
	const ticks = $derived([0, 1, 2, 3, 4].map((i) => (niceMax / 4) * i));
	const y = (cents: number) => pad.top + plotH - (cents / niceMax) * plotH;
	const band = $derived(plotW / Math.max(months.length, 1));
	const barW = $derived(Math.max(3, Math.min(18, band / 2 - 4)));

	let hover = $state<number | null>(null);
	const monthLabel = (m: string) =>
		new Date(m + '-01T00:00:00Z').toLocaleDateString('nl-BE', { month: 'short', timeZone: 'UTC' });
	const fullLabel = (m: string) =>
		new Date(m + '-01T00:00:00Z').toLocaleDateString('nl-BE', {
			month: 'long',
			year: 'numeric',
			timeZone: 'UTC'
		});
	const euroShort = (cents: number) =>
		new Intl.NumberFormat('nl-BE', { notation: 'compact', maximumFractionDigits: 1 }).format(
			cents / 100
		);
</script>

<div class="viz relative">
	<div class="mb-2 flex gap-4 text-xs text-slate-600">
		<span class="flex items-center gap-1.5"
			><span class="swatch" style="background: var(--series-income)"></span>Income</span
		>
		<span class="flex items-center gap-1.5"
			><span class="swatch" style="background: var(--series-spending)"></span>Spending</span
		>
	</div>
	<svg viewBox="0 0 {W} {H}" class="w-full" role="img" aria-label="Income and spending per month">
		{#each ticks as t (t)}
			<line x1={pad.left} x2={W - pad.right} y1={y(t)} y2={y(t)} class="grid" />
			<text x={pad.left - 8} y={y(t) + 4} text-anchor="end" class="axis">€ {euroShort(t)}</text>
		{/each}
		{#each months as m, i (m.month)}
			{@const x0 = pad.left + i * band}
			{@const cx = x0 + band / 2}
			<a href={hrefFor(m.month)} aria-label="{fullLabel(m.month)}: show categories">
				<rect
					x={x0}
					y={pad.top}
					width={band}
					height={plotH}
					class="hit {hover === i || selected === m.month ? 'active' : ''}"
					role="presentation"
					onmouseenter={() => (hover = i)}
					onmouseleave={() => (hover = null)}
				/>
				{#if m.incomeCents > 0}
					<path
						class="bar"
						style="fill: var(--series-income)"
						d={barPath(cx - barW - 1, y(m.incomeCents), barW, y(0) - y(m.incomeCents))}
					/>
				{/if}
				{#if m.expenseCents < 0}
					<path
						class="bar"
						style="fill: var(--series-spending)"
						d={barPath(cx + 1, y(-m.expenseCents), barW, y(0) - y(-m.expenseCents))}
					/>
				{/if}
			</a>
			{#if months.length <= 18 || i % 2 === 0}
				<text
					x={cx}
					y={H - 10}
					text-anchor="middle"
					class="axis {selected === m.month ? 'font-semibold' : ''}">{monthLabel(m.month)}</text
				>
			{/if}
		{/each}
		<line x1={pad.left} x2={W - pad.right} y1={y(0)} y2={y(0)} class="baseline" />
	</svg>

	{#if hover !== null}
		{@const m = months[hover]}
		<div
			class="pointer-events-none absolute z-10 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-md"
			style="left: {((pad.left + hover * band + band / 2) / W) *
				100}%; top: 24px; transform: translateX({hover > months.length / 2 ? '-105%' : '5%'})"
		>
			<p class="mb-1 font-medium">{fullLabel(m.month)}</p>
			<p class="flex justify-between gap-4">
				<span>Income</span><span class="tabular-nums">{formatCents(m.incomeCents)}</span>
			</p>
			<p class="flex justify-between gap-4">
				<span>Spending</span><span class="tabular-nums">{formatCents(-m.expenseCents)}</span>
			</p>
			<p class="mt-1 flex justify-between gap-4 border-t border-slate-100 pt-1 font-medium">
				<span>Net</span><span class="tabular-nums"
					>{formatCents(m.incomeCents + m.expenseCents)}</span
				>
			</p>
			<p class="mt-1 text-slate-400">Click to see categories</p>
		</div>
	{/if}
</div>

<style>
	.viz {
		--series-income: #257de0;
		--series-spending: #f47230;
	}
	.swatch {
		display: inline-block;
		width: 10px;
		height: 10px;
		border-radius: 2px;
	}
	.grid {
		stroke: #e2e8f0;
		stroke-width: 1;
	}
	.baseline {
		stroke: #94a3b8;
		stroke-width: 1;
	}
	.axis {
		fill: #64748b;
		font-size: 11px;
	}
	.hit {
		fill: transparent;
		cursor: pointer;
	}
	.hit.active {
		fill: #f1f5f9;
	}
	.bar {
		pointer-events: none;
	}
</style>
