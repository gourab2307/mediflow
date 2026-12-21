const { GoogleGenAI } = require('@google/genai');

let client;
let clientKey;

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim();
  if (!apiKey || !model) return null;
  if (!client || clientKey !== apiKey) {
    client = new GoogleGenAI({ apiKey, httpOptions: { timeout: 12000 } });
    clientKey = apiKey;
  }
  return { client, model };
}

module.exports = { getGeminiClient };
