/**
 * Phase 5.5: a short written summary of the monthly report by the local model, on top of
 * the figures of 3.5. The model only gets the report's own figures.
 */
import { eq } from 'drizzle-orm';
import type { Db } from '../db';
import { reports } from '../db/schema';
import { getReport, type MonthlyReport } from '../services/report';
import { chatCompletion, LlmError, type LlmConfig } from './llm';
import { forModel } from './tools';

export type SummaryLanguage = 'en' | 'nl';

export function summaryPrompt(report: MonthlyReport, language: SummaryLanguage) {
	const lang = language === 'nl' ? 'Dutch (Flemish, informal "je")' : 'English';
	return `Write a short summary (4 to 6 sentences, no headings, no lists) of this monthly personal finance report for Lars, in ${lang}. Mention what stands out: income vs spending, the biggest changes compared with earlier months, savings put aside against the targets, budgets that went over, subscriptions that changed, and anything to look at. Use only the figures below; don't invent anything and don't give financial advice. Amounts in euros, Belgian style (€ 1.234,56). If the report is marked incomplete, say so in the first sentence.

Report (JSON, amounts in euros):
${JSON.stringify(forModel(report))}`;
}

export async function summariseReport(
	cfg: LlmConfig,
	report: MonthlyReport,
	language: SummaryLanguage,
	fetchImpl?: typeof fetch
): Promise<string> {
	const r = await chatCompletion(cfg, {
		messages: [{ role: 'user', content: summaryPrompt(report, language) }],
		temperature: 0.3,
		fetchImpl
	});
	const text = r.content.trim();
	if (!text) throw new LlmError('The model wrote nothing.');
	return text.slice(0, 3000);
}

/** Writes (or rewrites) the summary of a stored report. */
export async function writeReportSummary(
	db: Db,
	cfg: LlmConfig,
	month: string,
	language: SummaryLanguage,
	fetchImpl?: typeof fetch
) {
	const r = await getReport(db, month);
	if (!r) throw new LlmError('There is no report for this month yet.');
	const summary = await summariseReport(cfg, r.content, language, fetchImpl);
	await db
		.update(reports)
		.set({ aiSummary: summary, aiSummaryModel: cfg.model ?? null })
		.where(eq(reports.month, month));
	return summary;
}
