const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const examples = [
  ['overview-api.md', ['overview']],
  ['patient-appointment-api.md', ['patients', 'appointments']],
  ['clinical-api.md', ['clinical-activity']],
  ['financial-inventory-api.md', ['financial', 'inventory']],
];

function reportFixtures() {
  return Object.fromEntries(examples.flatMap(([file, keys]) => {
    const markdown = readFileSync(join(__dirname, '../../analytics', file), 'utf8');
    const matches = [...markdown.matchAll(/```json\n([\s\S]+?)\n```/g)];
    return keys.map((key, index) => [key, JSON.parse(matches[index][1])]);
  }));
}

// Test-side parser for the exact CSV wire format, including embedded CR/LF.
function parseCsv(input) {
  const text = input.replace(/^\uFEFF/, '');
  const records = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && char === ',') {
      row.push(cell); cell = '';
    } else if (!quoted && char === '\r' && text[i + 1] === '\n') {
      records.push([...row, cell]); row = []; cell = ''; i++;
    } else cell += char;
  }
  assert.equal(quoted, false, 'complete quoted fields');
  assert.deepEqual(row, []);
  assert.equal(cell, '');
  const header = records.shift();
  return records.map((entry) => {
    assert.equal(entry.length, header.length, 'consistent CSV columns');
    return Object.fromEntries(header.map((key, i) => [key, entry[i]]));
  });
}

module.exports = { reportFixtures, parseCsv };

// Read the PDFKit standard-font drawing streams for assertions. Visual checks
// separately use the platform PDF renderer and its text extraction.
function pdfPages(bytes) {
  const { inflateSync } = require('node:zlib');
  const file = bytes.toString('latin1');
  assert.match(file, /^%PDF-/);
  assert.match(file, /%%EOF\s*$/);
  const streams = [...file.matchAll(/\/Length (\d+)\s*\/Filter \/FlateDecode\s*>>\s*stream\n/g)];
  const decoder = new TextDecoder('windows-1252');
  return streams.flatMap((match) => {
    const start = match.index + match[0].length;
    const stream = inflateSync(bytes.subarray(start, start + Number(match[1]))).toString('latin1');
    const lines = [...stream.matchAll(/\[([^\]\n]*)\] TJ/g)].map(([, chunks]) =>
      [...chunks.matchAll(/<([a-f0-9]+)>/g)].map(([, hex]) => decoder.decode(Buffer.from(hex, 'hex'))).join(''));
    return lines.length ? [lines.join('\n')] : [];
  });
}

module.exports.pdfPages = pdfPages;
