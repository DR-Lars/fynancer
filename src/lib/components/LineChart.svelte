<script lang="ts">
	import { formatCents } from '$lib/format';

	export interface LinePoint {
		date: string;
		cents: number | null;
		/** Extra lines shown in the tooltip, e.g. per account. */
		details?: { label: string; cents: number | null; note?: string }[];
		estimated?: boolean;
	}
	let {
		points,
		label,
		dateLabel = (d: string) => d,
		dashedFrom = null
	}: {
		points: LinePoint[];
		label: string;
		dateLabel?: (d: string) => string;
		/** Index from which the line is dashed (e.g. a forecast). */
		dashedFrom?: number | null;
	} = $props();

	const W = 760;
	const H = 260;
	const pad = { top: 16, right: 16, bottom: 28, left: 72 };
	const plotW = W - pad.left - pad.right;
	const plotH = H - pad.top - pad.bottom;

	const known = $derived(points.map((p) => p.cents).filter((c): c is number => c !== null));
	/** A "nice" step (1, 2, 2.5 or 5 × a power of ten euros) for about four gridlines. */
	const niceStep = (cents: number) => {
		const e = Math.max(cents / 100, 1);
		const pow = 10 ** Math.floor(Math.log10(e));
		return ([1, 2, 2.5, 5, 10].map((s) => s * pow).find((s) => s >= e) ?? 10 * pow) * 100;
	};
	const dataMax = $derived(Math.max(0, ...known));
	const dataMin = $derived(Math.min(0, ...known));
	const step = $derived(niceStep((dataMax - dataMin) / 4));
	const yMax = $derived(Math.max(step, Math.ceil(dataMax / step) * step));
	const yMin = $derived(Math.floor(dataMin / step) * step);
	const ticks = $derived(
		Array.from({ length: Math.round((yMax - yMin) / step) + 1 }, (_, i) => yMin + step * i)
	);
	const x = (i: number) =>
		pad.left + (points.length <= 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
	const y = (c: number) => pad.top + plotH - ((c - yMin) / (yMax - yMin || 1)) * plotH;

	function path(from: number, to: number) {
		let d = '';
		let pen = false;
		for (let i = from; i <= to && i < points.length; i++) {
			const c = points[i].cents;
			if (c === null) {
				pen = false;
				continue;
			}
			d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(c).toFixed(1)} `;
			pen = true;
		}
		return d;
	}
	const solidEnd = $derived(dashedFrom ?? points.length - 1);

	let hover = $state<number | null>(null);
	function onMove(e: MouseEvent) {
		const svg = e.currentTarget as SVGSVGElement;
		const rect = svg.getBoundingClientRect();
		const px = ((e.clientX - rect.left) / rect.width) * W;
		const i = Math.round(((px - pad.left) / plotW) * (points.length - 1));
		hover = Math.max(0, Math.min(points.length - 1, i));
	}
	const euroShort = (cents: number) =>
		new Intl.NumberFormat('nl-BE', { notation: 'compact', maximumFractionDigits: 1 }).format(
			cents / 100
		);
	const labelEvery = $derived(Math.max(1, Math.ceil(points.length / 12)));
</script>

<div class="viz relative">
	<svg
		viewBox="0 0 {W} {H}"
		class="w-full"
		role="img"
		aria-label={label}
		onmousemove={onMove}
		onmouseleave={() => (hover = null)}
	>
		{#each ticks as t (t)}
			<line
				x1={pad.left}
				x2={W - pad.right}
				y1={y(t)}
				y2={y(t)}
				class={t === 0 ? 'zero' : 'grid'}
			/>
			<text x={pad.left - 8} y={y(t) + 4} text-anchor="end" class="axis">€ {euroShort(t)}</text>
		{/each}
		{#each points as p, i (p.date)}
			{#if i % labelEvery === 0}
				<text x={x(i)} y={H - 10} text-anchor="middle" class="axis">{dateLabel(p.date)}</text>
			{/if}
		{/each}
		<path d={path(0, solidEnd)} class="line" />
		{#if dashedFrom !== null}
			<path d={path(dashedFrom, points.length - 1)} class="line dashed" />
		{/if}
		{#if hover !== null && points[hover].cents !== null}
			<line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + plotH} class="crosshair" />
			<circle cx={x(hover)} cy={y(points[hover].cents!)} r="5" class="marker" />
		{/if}
		<rect x={pad.left} y={pad.top} width={plotW} height={plotH} fill="transparent" />
	</svg>

	{#if hover !== null}
		{@const p = points[hover]}
		<div
			class="pointer-events-none absolute z-10 min-w-52 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-md"
			style="left: {(x(hover) / W) * 100}%; top: 8px; transform: translateX({hover >
			points.length / 2
				? '-105%'
				: '5%'})"
		>
			<p class="mb-1 font-medium">
				{dateLabel(p.date)}{dashedFrom !== null && hover >= dashedFrom && hover > 0
					? ' (expected)'
					: ''}
			</p>
			<p class="flex justify-between gap-4 font-medium">
				<span>{label}</span><span class="tabular-nums">{formatCents(p.cents)}</span>
			</p>
			{#each p.details ?? [] as d (d.label)}
				<p class="flex justify-between gap-4 text-slate-600">
					<span>{d.label}{d.note ? ` (${d.note})` : ''}</span><span class="tabular-nums"
						>{formatCents(d.cents)}</span
					>
				</p>
			{/each}
		</div>
	{/if}
</div>

<style>
	.grid {
		stroke: #e2e8f0;
	}
	.zero {
		stroke: #94a3b8;
	}
	.axis {
		fill: #64748b;
		font-size: 11px;
	}
	.line {
		fill: none;
		stroke: #257de0;
		stroke-width: 2;
		stroke-linejoin: round;
		stroke-linecap: round;
	}
	.dashed {
		stroke-dasharray: 5 4;
	}
	.crosshair {
		stroke: #94a3b8;
		stroke-dasharray: 3 3;
	}
	.marker {
		fill: #257de0;
		stroke: #fff;
		stroke-width: 2;
	}
</style>
