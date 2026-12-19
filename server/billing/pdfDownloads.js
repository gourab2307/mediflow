const { Types } = require('mongoose');
const { readInvoicePdf, readReceiptPdf, MAX_PDF_PAYMENTS, MAX_PDF_ITEMS } = require('./pdfRecords');
const { renderPdf } = require('./renderPdf');
const { UnsupportedPdfTextError } = require('./pdfLayout');

const MAX_CONCURRENT_PDFS = 4;
const MAX_PAISE = BigInt(Number.MAX_SAFE_INTEGER);

function sendDocument(res, bytes, prefix, identifier) {
  const slug = identifier.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 140).replace(/^-+|-+$/g, '');
  const filename = prefix + (slug ? '-' + slug : '') + '.pdf';
  return res.status(200).set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': 'attachment; filename="' + filename + '"',
    'Content-Length': bytes.length.toString(),
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Expose-Headers': 'Content-Disposition',
  }).end(bytes);
}

async function invoicePdfBytes(invoice, { PDFDocument, BillingError, invoiceBalance, patientCopy = false }) {
  if (invoice.history.length > MAX_PDF_PAYMENTS || invoice.lineItems.length > MAX_PDF_ITEMS) {
    throw new BillingError(422, 'This invoice exceeds the document size limit. Use invoice details to view its full history.');
  }
  let paid = 0n;
  for (const payment of invoice.history) {
    if (payment.status !== 'Successful') continue;
    if (!Number.isSafeInteger(payment.amountPaise) || payment.amountPaise <= 0) {
      throw new BillingError(500, 'The invoice has an invalid recorded payment amount.');
    }
    paid += BigInt(payment.amountPaise);
  }
  if (paid > MAX_PAISE) throw new BillingError(500, 'An invoice balance is outside the supported range.');
  const totals = invoiceBalance(invoice, Number(paid));
  const printable = patientCopy ? { ...invoice, issuedByName: undefined, patientCopy: true } : invoice;
  return renderPdf(PDFDocument, { invoice: { ...printable, ...totals }, history: invoice.history });
}

async function receiptPdfBytes(invoice, { PDFDocument, patientCopy = false }) {
  const printable = patientCopy ? { ...invoice, patientCopy: true,
    payment: { ...invoice.payment, recordedByName: undefined, recorder: undefined,
      transactionReference: undefined, remarks: undefined } } : invoice;
  return renderPdf(PDFDocument, { invoice: printable, payment: printable.payment });
}

// Register after the billing router's authentication and before its error handler.
function registerPdfDownloads(router, { PDFDocument, BillingError, validateId, invoiceBalance }) {
  let active = 0;
  function limit(handler) {
    return async (req, res) => {
      if (active >= MAX_CONCURRENT_PDFS) {
        throw new BillingError(503, 'PDF downloads are busy. Please try again.');
      }
      active++;
      try {
        await handler(req, res);
      } catch (error) {
        if (error instanceof UnsupportedPdfTextError) throw new BillingError(422, error.message);
        if (error.code === 50) throw new BillingError(503, 'The document query timed out. Please try again.');
        throw error;
      } finally {
        active--;
      }
    };
  }

  router.get('/invoices/:id/pdf', limit(async (req, res) => {
    validateId(req.params.id, 'invoice');
    const invoice = await readInvoicePdf(new Types.ObjectId(req.params.id));
    if (!invoice) throw new BillingError(404, 'Invoice not found.');
    const bytes = await invoicePdfBytes(invoice, { PDFDocument, BillingError, invoiceBalance });
    if (!res.destroyed) sendDocument(res, bytes, 'invoice', invoice.invoiceNumber);
  }));

  router.get('/invoices/:id/payments/:paymentId/pdf', limit(async (req, res) => {
    validateId(req.params.id, 'invoice');
    validateId(req.params.paymentId, 'payment');
    const invoice = await readReceiptPdf(new Types.ObjectId(req.params.id), new Types.ObjectId(req.params.paymentId));
    if (!invoice?.payment) throw new BillingError(404, 'Payment not found for this invoice.');
    const bytes = await receiptPdfBytes(invoice, { PDFDocument });
    if (!res.destroyed) sendDocument(res, bytes, 'receipt', invoice.payment.receiptNumber);
  }));
}

module.exports = { registerPdfDownloads, sendDocument, invoicePdfBytes, receiptPdfBytes };
