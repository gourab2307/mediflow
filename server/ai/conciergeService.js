const { getGeminiClient } = require('./geminiClient');
const systemInstruction = require('./systemPrompt');

class ConciergeError extends Error {
  constructor(code) { super(code); this.code = code; }
}

async function getConciergeReply(message, history = []) {
  const provider = getGeminiClient();
  if (!provider) throw new ConciergeError('unavailable');
  try {
    const response = await provider.client.models.generateContent({
      model: provider.model,
      contents: [
        ...history.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] })),
        { role: 'user', parts: [{ text: message }] },
      ],
      config: { systemInstruction, maxOutputTokens: 350, temperature: 0.3, httpOptions: { timeout: 12000 } },
    });
    const reply = response.text?.trim();
    if (!reply) throw new ConciergeError('empty');
    return reply;
  } catch (error) {
    if (error instanceof ConciergeError) throw error;
    if (error.status === 429 || error.code === 429) throw new ConciergeError('quota');
    if (error.name === 'AbortError' || error.code === 'ETIMEDOUT' || error.code === 'DEADLINE_EXCEEDED') throw new ConciergeError('timeout');
    throw new ConciergeError('provider');
  }
}

module.exports = { getConciergeReply, ConciergeError };
