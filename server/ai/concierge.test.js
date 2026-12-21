const test = require('node:test');
const assert = require('node:assert/strict');

function mockedService(generate, dispatch) {
  const clientPath = require.resolve('./geminiClient');
  const dispatcherPath = require.resolve('./tools/dispatcher');
  const servicePath = require.resolve('./conciergeService');
  const savedClient = require.cache[clientPath];
  const savedDispatcher = require.cache[dispatcherPath];
  const savedService = require.cache[servicePath];
  require.cache[clientPath] = { id: clientPath, filename: clientPath, loaded: true,
    exports: { getGeminiClient: () => ({ model: 'mock-model', client: { models: { generateContent: generate } } }) } };
  require.cache[dispatcherPath] = { id: dispatcherPath, filename: dispatcherPath, loaded: true,
    exports: { dispatch, ToolError: class ToolError extends Error {},
      validateKnowledgeArgs: (args) => {
        if (typeof args?.query !== 'string' || !args.query.trim()) throw Error('invalid');
        return args.query.trim();
      } } };
  delete require.cache[servicePath];
  const service = require('./conciergeService');
  return { service, restore() {
    if (savedClient) require.cache[clientPath] = savedClient; else delete require.cache[clientPath];
    if (savedDispatcher) require.cache[dispatcherPath] = savedDispatcher; else delete require.cache[dispatcherPath];
    if (savedService) require.cache[servicePath] = savedService; else delete require.cache[servicePath];
  } };
}

function toolResponse(calls) {
  return { functionCalls: calls, candidates: [{ content: { role: 'model', parts: calls.map((functionCall) => ({ functionCall })) } }] };
}

test('conversation history, hybrid tools, deduplicated sources and per-request isolation', async () => {
  const seen = [];
  let generations = 0;
  const calls = [];
  const mock = mockedService(async (request) => {
    seen.push(request);
    generations += 1;
    if (generations === 1) return toolResponse([
      { name: 'searchKnowledge', args: { query: 'booking process' } },
      { name: 'getDepartments', args: {} },
    ]);
    if (generations === 2) return toolResponse([{ name: 'searchKnowledge', args: { query: 'booking process' } }]);
    return { text: 'Use the patient portal to book after choosing a department.' };
  }, async (name, args) => {
    calls.push(name);
    if (name === 'searchKnowledge') return { chunks: [
      { documentId: 'booking', title: 'Booking', content: 'Public guidance' },
      { documentId: 'booking', title: 'Booking', content: 'More public guidance' },
    ] };
    return { departments: [] };
  });
  try {
    const history = [{ role: 'user', content: 'How do I book?' },
      { role: 'assistant', content: 'Use the patient portal.' }];
    const answer = await mock.service.getConciergeReply('Which department?', history);
    assert.deepEqual(calls, ['searchKnowledge', 'getDepartments']);
    assert.deepEqual(answer.sources, [{ documentId: 'booking', title: 'Booking' }]);
    assert.deepEqual(seen[0].contents.slice(0, 3).map((item) => item.role), ['user', 'model', 'user']);
    assert.equal(seen[0].contents[2].parts[0].text, 'Which department?');
    assert.equal(seen[0].config.maxOutputTokens, 350);
    assert.equal(seen[0].config.tools[0].functionDeclarations.some((item) => item.name === 'searchKnowledge'), true);
    const second = await mock.service.getConciergeReply('Another question');
    assert.equal(second.sources, undefined);
  } finally { mock.restore(); }
});

test('cancelled request schedules no further generation or tools', async () => {
  const controller = new AbortController();
  let generations = 0;
  let tools = 0;
  const mock = mockedService(async () => {
    generations += 1;
    controller.abort({ code: 'client' });
    return toolResponse([{ name: 'getDepartments', args: {} }]);
  }, async () => { tools += 1; return {}; });
  const priorWarn = console.warn;
  console.warn = () => {};
  try {
    await assert.rejects(mock.service.getConciergeReply('List departments', [], { signal: controller.signal }),
      (error) => error.code === 'cancelled');
    assert.equal(generations, 1);
    assert.equal(tools, 0);
  } finally { console.warn = priorWarn; mock.restore(); }
});
