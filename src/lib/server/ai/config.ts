import { config } from '../config';
import type { LlmConfig } from './llm';

export function llmConfig(): LlmConfig {
	const c = config();
	return {
		baseUrl: c.AI_BASE_URL,
		model: c.AI_MODEL,
		embedModel: c.AI_EMBED_MODEL,
		apiKey: c.AI_API_KEY
	};
}
