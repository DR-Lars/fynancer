import { Marked, type Tokens } from 'marked';

const escapeHtml = (s: string) =>
	s.replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
	);

/**
 * Markdown for model answers. Raw HTML is shown as text (the model may repeat transaction
 * descriptions, which are bank data), and links only go to http(s) or pages of the app.
 */
const md = new Marked({
	gfm: true,
	breaks: true,
	renderer: {
		html: (t: Tokens.HTML | Tokens.Tag) => escapeHtml(t.text),
		link(t: Tokens.Link) {
			const href = t.href ?? '';
			const text = this.parser.parseInline(t.tokens);
			if (!/^(https?:\/\/|\/(?!\/))/i.test(href)) return text;
			const external = /^https?:/i.test(href);
			return `<a href="${escapeHtml(href)}"${external ? ' target="_blank" rel="noreferrer"' : ''}>${text}</a>`;
		},
		image: (t: Tokens.Image) => escapeHtml(t.text ?? '')
	}
});

export function renderMarkdown(text: string): string {
	return md.parse(text, { async: false }) as string;
}
