<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { renderMarkdown } from '$lib/markdown';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Tool = { id: string; name: string; args: string; ok: boolean; running?: boolean };
	type Msg = { role: 'user' | 'assistant'; content: string; tools: Tool[]; error?: boolean };

	let messages = $state<Msg[]>([]);
	let chatId = $state<number | null>(null);
	$effect(() => {
		messages = data.messages.map((m) => ({ ...m, tools: [...m.tools] }));
		chatId = data.chatId;
	});

	let question = $state('');
	let busy = $state(false);
	let controller: AbortController | null = null;
	let scroller = $state<HTMLElement>();

	const TOOL_LABELS: Record<string, string> = {
		overview: 'accounts and categories',
		monthly_totals: 'income and spending per month',
		spending_by_category: 'spending per category',
		compare_periods: 'comparing periods',
		find_transactions: 'searching transactions',
		list_recurring: 'recurring payments',
		account_envelopes: 'envelopes',
		budget_month: 'budgets',
		pension_year: 'pension savings',
		list_alerts: 'alerts',
		tax_year: 'tax overview',
		shared_balances: 'shared costs',
		list_documents: 'documents',
		monthly_report: 'monthly report',
		forecast: 'forecast',
		portfolio_summary: 'portfolio',
		net_worth: 'net worth',
		bank_sync_status: 'bank sync'
	};
	const label = (name: string) => TOOL_LABELS[name] ?? name;
	const argText = (args: string) => {
		try {
			const o = JSON.parse(args || '{}');
			const parts = Object.entries(o).map(([k, v]) => `${k}: ${v}`);
			return parts.length ? parts.join(', ') : '';
		} catch {
			return args;
		}
	};

	const EXAMPLES = [
		'What did I spend on groceries this month compared to last month?',
		'Which subscriptions got more expensive this year?',
		'How much did I put aside on KBC and Keytrade in the last 6 months?',
		'Hoeveel pensioensparen heb ik dit jaar al gestort?'
	];

	function scrollDown() {
		queueMicrotask(() => scroller?.scrollTo({ top: scroller.scrollHeight }));
	}

	async function ask(text = question) {
		text = text.trim();
		if (!text || busy) return;
		question = '';
		busy = true;
		messages.push({ role: 'user', content: text, tools: [] });
		messages.push({ role: 'assistant', content: '', tools: [] });
		const answer = messages[messages.length - 1];
		scrollDown();
		controller = new AbortController();
		try {
			const res = await fetch('/chat/stream', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ chatId, question: text }),
				signal: controller.signal
			});
			if (!res.ok || !res.body) {
				const msg = await res.text();
				throw new Error(msg.replace(/<[^>]+>/g, '').slice(0, 300) || res.statusText);
			}
			const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
			let buf = '';
			for (;;) {
				const { value, done } = await reader.read();
				if (done) break;
				buf += value;
				let i: number;
				while ((i = buf.indexOf('\n\n')) >= 0) {
					const line = buf.slice(0, i).replace(/^data:\s*/, '');
					buf = buf.slice(i + 2);
					const e = JSON.parse(line);
					if (e.type === 'chat') {
						chatId = e.id;
					} else if (e.type === 'tool') {
						answer.tools.push({
							id: String(answer.tools.length),
							name: e.name,
							args: JSON.stringify(e.args),
							ok: true,
							running: true
						});
					} else if (e.type === 'tool_done') {
						const t = answer.tools.findLast((x) => x.name === e.name && x.running);
						if (t) {
							t.running = false;
							t.ok = e.ok;
						}
					} else if (e.type === 'text') {
						answer.content += e.delta;
					} else if (e.type === 'error') {
						answer.content += (answer.content ? '\n\n' : '') + `⚠ ${e.message}`;
						answer.error = true;
					}
					scrollDown();
				}
			}
		} catch (err) {
			if ((err as Error).name !== 'AbortError') {
				answer.content += `⚠ ${(err as Error).message}`;
				answer.error = true;
			}
		} finally {
			busy = false;
			controller = null;
			// Reload from the server (the stored conversation), on its own address.
			if (chatId && data.chatId !== chatId)
				await goto(`/chat?id=${chatId}`, { replaceState: true, noScroll: true, keepFocus: true });
			else await invalidateAll();
			scrollDown();
		}
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			ask();
		}
	}
</script>

<svelte:head><title>{data.title ?? 'Chat'} · Fynancer</title></svelte:head>

<div class="grid h-[calc(100vh-7rem)] gap-4 lg:grid-cols-[16rem_1fr]">
	<aside
		class="hidden flex-col overflow-hidden rounded-xl border border-slate-200 bg-white lg:flex"
	>
		<button
			class="m-3 rounded-md bg-slate-900 px-3 py-2 text-sm text-white"
			onclick={() => goto('/chat')}>New conversation</button
		>
		<ul class="flex-1 overflow-y-auto px-2 pb-2 text-sm">
			{#each data.chats as c (c.id)}
				<li
					class="group flex items-center rounded-md {c.id === chatId
						? 'bg-slate-100'
						: 'hover:bg-slate-50'}"
				>
					<a href="/chat?id={c.id}" class="flex-1 truncate px-2 py-1.5" title={c.title}>{c.title}</a
					>
					<form method="POST" action="?/delete" use:enhance class="hidden group-hover:block">
						<input type="hidden" name="id" value={c.id} />
						<button
							class="px-2 text-slate-400 hover:text-red-700"
							title="Delete"
							aria-label="Delete conversation">×</button
						>
					</form>
				</li>
			{:else}
				<li class="px-2 py-1.5 text-slate-400">No conversations yet.</li>
			{/each}
		</ul>
	</aside>

	<section class="flex min-h-0 flex-col rounded-xl border border-slate-200 bg-white">
		<div bind:this={scroller} class="flex-1 space-y-4 overflow-y-auto p-4">
			{#if !data.configured}
				<div
					class="mx-auto max-w-xl rounded-lg bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200"
				>
					<p class="mb-2 font-medium">No AI model is set up.</p>
					<p>
						Set <code>AI_BASE_URL</code> (e.g. <code>http://drodysseus:11434/v1</code> for Ollama)
						and
						<code>AI_MODEL</code> (a model with tool calling, e.g. <code>qwen3:14b</code>) and
						restart Fynancer.
					</p>
				</div>
			{:else if !messages.length}
				<div class="mx-auto mt-8 max-w-xl text-center">
					<h1 class="mb-1 text-xl font-semibold">Ask about your finances</h1>
					<p class="mb-6 text-sm text-slate-500">
						Answered by {data.model} on your own server, from Fynancer's figures. It can read, not change.
					</p>
					<div class="grid gap-2 text-left text-sm sm:grid-cols-2">
						{#each EXAMPLES as ex (ex)}
							<button
								class="rounded-lg border border-slate-200 p-3 text-slate-700 hover:bg-slate-50"
								onclick={() => ask(ex)}>{ex}</button
							>
						{/each}
					</div>
				</div>
			{/if}

			{#each messages as m, i (i)}
				{#if m.role === 'user'}
					<div class="flex justify-end">
						<div
							class="max-w-[80%] rounded-2xl bg-slate-900 px-4 py-2 text-sm whitespace-pre-wrap text-white"
						>
							{m.content}
						</div>
					</div>
				{:else}
					<div class="max-w-[90%] text-sm">
						{#if m.tools.length}
							<div class="mb-2 flex flex-wrap gap-1.5">
								{#each m.tools as t, j (j)}
									<span
										class="rounded-full px-2 py-0.5 text-xs ring-1 {t.ok
											? 'bg-slate-50 text-slate-600 ring-slate-200'
											: 'bg-red-50 text-red-700 ring-red-200'}"
										title={argText(t.args)}
										>{t.running ? '⋯' : t.ok ? '✓' : '✗'} {label(t.name)}</span
									>
								{/each}
							</div>
						{/if}
						{#if m.content}
							<div class="prose-chat {m.error ? 'text-red-700' : 'text-slate-800'}">
								<!-- eslint-disable-next-line svelte/no-at-html-tags -- escaped in renderMarkdown -->
								{@html renderMarkdown(m.content)}
							</div>
						{:else if busy && i === messages.length - 1}
							<span class="text-slate-400">Thinking…</span>
						{/if}
					</div>
				{/if}
			{/each}
		</div>

		<form
			class="flex items-end gap-2 border-t border-slate-200 p-3"
			onsubmit={(e) => {
				e.preventDefault();
				ask();
			}}
		>
			<textarea
				bind:value={question}
				onkeydown={onKey}
				rows="2"
				disabled={!data.configured}
				placeholder="Ask a question… (Enter to send, Shift+Enter for a new line)"
				class="flex-1 resize-none rounded-md border-slate-300 text-sm"
			></textarea>
			{#if busy}
				<button
					type="button"
					class="rounded-md border border-slate-300 px-4 py-2 text-sm"
					onclick={() => controller?.abort()}>Stop</button
				>
			{:else}
				<button
					class="rounded-md bg-slate-900 px-4 py-2 text-sm text-white"
					disabled={!data.configured || !question.trim()}>Send</button
				>
			{/if}
		</form>
	</section>
</div>

<style>
	.prose-chat :global(p) {
		margin: 0 0 0.5rem;
	}
	.prose-chat :global(ul),
	.prose-chat :global(ol) {
		margin: 0 0 0.5rem 1.25rem;
		list-style: disc;
	}
	.prose-chat :global(ol) {
		list-style: decimal;
	}
	.prose-chat :global(table) {
		margin: 0.25rem 0 0.75rem;
		border-collapse: collapse;
		font-variant-numeric: tabular-nums;
	}
	.prose-chat :global(th),
	.prose-chat :global(td) {
		border-bottom: 1px solid rgb(226 232 240);
		padding: 0.25rem 0.75rem 0.25rem 0;
		text-align: left;
	}
	.prose-chat :global(code) {
		background: rgb(241 245 249);
		padding: 0 0.25rem;
		border-radius: 0.25rem;
	}
	.prose-chat :global(a) {
		text-decoration: underline;
	}
	.prose-chat :global(h1),
	.prose-chat :global(h2),
	.prose-chat :global(h3) {
		font-weight: 600;
		margin: 0.5rem 0 0.25rem;
	}
</style>
