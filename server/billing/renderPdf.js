const { buffer } = require('node:stream/consumers');
const { layoutInvoice, layoutReceipt } = require('./pdfLayout');

const MAX_PAGES = 80;
const MAX_PDF_BYTES = 4 * 1024 * 1024;

async function renderPdf(PDFDocument, { invoice, history, payment, generatedAt = new Date() }) {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 42, bottom: 30, left: 42, right: 42 },
    autoFirstPage: false,
    bufferPages: true,
    info: { Title: payment ? 'MediFlow payment receipt' : 'MediFlow invoice', Author: 'MediFlow' },
  });
  let pages = 0;
  let bytes = 0;
  doc.on('pageAdded', () => {
    if (++pages > MAX_PAGES) throw new Error('The document exceeds the PDF page limit.');
  });
  const output = buffer(doc);
  doc.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > MAX_PDF_BYTES) doc.destroy(new Error('The document exceeds the PDF size limit.'));
  });
  try {
    if (payment) layoutReceipt(doc, invoice, payment, generatedAt);
    else layoutInvoice(doc, invoice, history, generatedAt);
    doc.end();
  } catch (error) {
    doc.destroy(error);
  }
  return output;
}

module.exports = { renderPdf };
