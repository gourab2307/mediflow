const { createHash } = require('node:crypto');
const DEFAULT_SIZE = 1200;
const DEFAULT_OVERLAP = 120;
function splitParagraph(text, size, overlap) {
  if (text.length <= size) return [text];
  const parts = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const space = text.lastIndexOf(' ', end);
      if (space > start + size / 2) end = space;
    }
    parts.push(text.slice(start, end).trim());
    if (end >= text.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return parts;
}
function chunkDocument(doc, { size = DEFAULT_SIZE, overlap = DEFAULT_OVERLAP } = {}) {
  if (!Number.isInteger(size) || size < 200 || size > 4000 || !Number.isInteger(overlap) || overlap < 0 || overlap >= size / 2) throw new Error('Invalid chunking configuration.');
  const paragraphs = doc.paragraphs.flatMap((p) => splitParagraph(p.trim(), size, overlap));
  const chunks = [];
  let current = '';
  for (const paragraph of paragraphs) {
    if (current && (current.length + 2 + paragraph.length > size || doc.category === 'faq')) {
      chunks.push(current);
      current = '';
    }
    current = current ? current + '\n\n' + paragraph : paragraph;
  }
  if (current) chunks.push(current);
  return chunks.map((content, chunkIndex) => {
    const fullContent = doc.title + '\n\n' + content;
    return { chunkId: `${doc.id}:${chunkIndex}`, documentId: doc.id, title: doc.title,
      category: doc.category, content: fullContent, sourceReference: doc.source, chunkIndex,
      contentHash: createHash('sha256').update(fullContent).digest('hex') };
  });
}
module.exports = { chunkDocument, DEFAULT_SIZE, DEFAULT_OVERLAP };
