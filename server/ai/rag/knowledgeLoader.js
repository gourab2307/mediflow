const fs = require('node:fs');
const path = require('node:path');
const FILE = path.join(__dirname, 'knowledge', 'public-portal.json');
function validateKnowledge(documents) {
  if (!Array.isArray(documents) || !documents.every((doc) =>
    doc && /^[a-z0-9-]+$/.test(doc.id) && typeof doc.title === 'string' && doc.title.trim() &&
    typeof doc.category === 'string' && typeof doc.source === 'string' &&
    Array.isArray(doc.paragraphs) && doc.paragraphs.length > 0 &&
    doc.paragraphs.every((p) => typeof p === 'string' && p.trim()))) throw new Error('Invalid public knowledge documents.');
  if (new Set(documents.map((doc) => doc.id)).size !== documents.length) throw new Error('Duplicate knowledge document ID.');
  return documents;
}
function loadKnowledge() { return validateKnowledge(JSON.parse(fs.readFileSync(FILE, 'utf8'))); }
module.exports = { loadKnowledge, validateKnowledge };
