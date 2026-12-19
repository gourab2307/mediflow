const ink = '#102A43';
const muted = '#526478';
const teal = '#0F766E';
const line = '#DCE7E7';
const pale = '#F0F7F7';
const left = 42;
const right = 553;
const width = right - left;
const contentBottom = 762;
const number = new Intl.NumberFormat('en-IN');
const date = new Intl.DateTimeFormat('en-IN', {
  year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
});
const { issuerPdfFields, pdfIssuerText, hasConfiguredIssuer } = require('../settings/hospitalIssuer');
const unsupportedGlyph = /[^\n\x20-\x7e\u00a0-\u00ffƒ–—‘’‚“”„†‡•…€‰‹›ˆ™Œœ˜ŠšŸŽž]/u;

class UnsupportedPdfTextError extends Error {
  constructor(field) {
    super(`The ${field} contains characters the PDF font cannot display. The document was not generated.`);
  }
}

function money(paise) {
  if (!Number.isSafeInteger(paise) || paise < 0) throw new Error('Invalid PDF amount.');
  const exact = BigInt(paise);
  return 'INR ' + number.format(exact / 100n) + '.' + String(exact % 100n).padStart(2, '0');
}

function day(value) {
  return value ? date.format(new Date(value)) : 'Unavailable';
}

// Length caps reject malformed legacy data instead of clipping financial identifiers.
function text(value, field = 'billing text') {
  if (typeof value !== 'string' || value.length > 2000) throw new Error('Invalid PDF text.');
  const normalized = value.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  if (unsupportedGlyph.test(normalized)) throw new UnsupportedPdfTextError(field);
  return normalized;
}

function createLayout(doc, title, identifier, generatedAt) {
  let y;

  function type(size, bold, color = ink) {
    return doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
  }

  function measure(value, columnWidth, size = 10, bold = false) {
    return type(size, bold).heightOfString(value, { width: columnWidth, lineGap: 2 });
  }

  function write(value, x, top, columnWidth, { size = 10, bold = false, color = ink, align = 'left' } = {}) {
    type(size, bold, color).text(value, x, top, { width: columnWidth, align, lineGap: 2 });
  }

  function divider(top) {
    doc.strokeColor(line).lineWidth(0.7).moveTo(left, top).lineTo(right, top).stroke();
  }

  function page(first = false) {
    doc.addPage();
    doc.roundedRect(left, 39, 30, 30, 7).fill(teal);
    doc.strokeColor('#FFFFFF').lineWidth(2).moveTo(left + 8, 54).lineTo(left + 22, 54).stroke();
    doc.moveTo(left + 15, 47).lineTo(left + 15, 61).stroke();
    write('MediFlow', left + 40, 43, 150, { size: 17, bold: true });
    write('BILLING RECORDS', right - 155, 49, 155, { size: 9, bold: true, color: teal, align: 'right' });
    divider(82);
    write(first ? title : title + ' | Continued', left, 102, width,
      { size: first ? 28 : 16, bold: true });
    const top = first ? 142 : 128;
    write(identifier, left, top, width, { size: 11, bold: true, color: teal });
    y = top + measure(identifier, width, 11, true) + 21;
  }

  function reserve(height) {
    if (y + height > contentBottom) page();
    if (y + height > contentBottom) throw new Error('A PDF section exceeds the page size.');
  }

  function section(label) {
    reserve(44);
    write(label, left, y, width, { size: 14, bold: true });
    y += 24;
  }

  function fields(entries) {
    const cellWidth = (width - 20) / 2;
    for (let index = 0; index < entries.length; index += 2) {
      const pair = entries.slice(index, index + 2);
      const height = Math.max(...pair.map(([, value]) => measure(value, cellWidth))) + 26;
      reserve(height);
      pair.forEach(([label, value], column) => {
        const x = left + column * (cellWidth + 20);
        write(label, x, y, cellWidth, { size: 9, bold: true, color: muted });
        write(value, x, y + 14, cellWidth);
      });
      y += height;
    }
  }

  function paragraph(value) {
    const height = measure(value, width);
    reserve(height + 12);
    write(value, left, y, width);
    y += height + 12;
  }

  function table(label, columns, rows, { summary = false } = {}) {
    const cells = columns.map((column, index) => ({
      ...column,
      x: left + columns.slice(0, index).reduce((offset, previous) => offset + previous.width, 0),
    }));
    const headerHeight = 25;
    function header() {
      if (label) section(label);
      doc.rect(left, y, width, headerHeight).fill(summary ? teal : pale);
      for (const { heading, x, width: cellWidth, align } of cells) {
        write(heading, x + 9, y + 7, cellWidth - 18, { size: 9, bold: true, color: summary ? '#FFFFFF' : ink, align });
      }
      y += headerHeight;
    }

    let newTable = true;
    for (const row of rows) {
      const height = Math.max(...row.map((value, index) => measure(value, cells[index].width - 18))) + 14;
      const overhead = headerHeight + (label ? 24 : 0);
      if (y + height + (newTable ? overhead : 0) > contentBottom) {
        page();
        newTable = true;
      }
      if (y + height + (newTable ? overhead : 0) > contentBottom) throw new Error('A PDF row exceeds the page size.');
      if (newTable) header();
      newTable = false;
      for (const [index, value] of row.entries()) {
        const { x, width: cellWidth, align } = cells[index];
        write(value, x + 9, y + 6, cellWidth - 18, { align });
      }
      y += height;
      divider(y);
    }
    y += 15;
  }

  page(true);
  return {
    fields, paragraph, section, table,
    footer(note = '') {
      const { count } = doc.bufferedPageRange();
      for (let index = 0; index < count; index++) {
        doc.switchToPage(index);
        divider(784);
        write('MediFlow  |  Generated ' + day(generatedAt) + ' UTC' + note, left, 795, 385, { size: 8, color: muted });
        write('Page ' + (index + 1) + ' of ' + count, right - 100, 795, 100, { size: 8, color: muted, align: 'right' });
      }
    },
  };
}

function layoutInvoice(doc, invoice, payments, generatedAt) {
  const layout = createLayout(doc, 'Invoice', text(invoice.invoiceNumber), generatedAt);
  layout.fields([
    ...(hasConfiguredIssuer(invoice.issuerSnapshot) ? issuerPdfFields(invoice.issuerSnapshot) : []),
    ...(invoice.issuedByName ? [['Issued by', pdfIssuerText(invoice.issuedByName)]] : []),
    ['Issued (UTC)', day(invoice.issuedAt)],
    ['Appointment (UTC)', day(invoice.snapshot.appointmentDate)],
    ['Patient', text(invoice.snapshot.patientName, 'patient name')],
    ['Doctor', text(invoice.snapshot.doctorName, 'doctor name')],
    ['Department', text(invoice.snapshot.departmentName, 'department name')],
    ['Payment status', text(invoice.paymentStatus)],
  ]);
  layout.table('Itemized charges', [
    { heading: 'Description', width: 371 },
    { heading: 'Amount', width: 140, align: 'right' },
  ], invoice.lineItems.map(({ description, amountPaise }) => [text(description), money(amountPaise)]));
  layout.table(null, [
    { heading: 'Invoice balance', width: 371 },
    { heading: 'Amount', width: 140, align: 'right' },
  ], [
    ['Invoice total', money(invoice.totalAmountPaise)],
    ['Amount paid', money(invoice.amountPaidPaise)],
    ['Outstanding balance', money(invoice.outstandingBalancePaise)],
  ], { summary: true });
  if (invoice.paymentStatus === 'Void') layout.paragraph('Void invoice. No amount is due. Historical payments remain listed below.');
  if (payments.length) {
    layout.table('Payment history', [
      { heading: 'Receipt number', width: 213 },
      { heading: 'Date (UTC)', width: 79 },
      { heading: 'Method / status', width: 101 },
      { heading: 'Amount', width: 118, align: 'right' },
    ], payments.map((payment) => [
      text(payment.receiptNumber), day(payment.paymentDate), text(payment.method + '\n' + payment.status), money(payment.amountPaise),
    ]));
  } else {
    layout.section('Payment history');
    layout.paragraph('No recorded payments.');
  }
  layout.footer(invoice.patientCopy ? '  |  Patient billing copy' : '  |  Administrative billing record');
}

function layoutReceipt(doc, invoice, payment, generatedAt) {
  const layout = createLayout(doc, 'Payment receipt', text(payment.receiptNumber), generatedAt);
  layout.fields([
    ...(hasConfiguredIssuer(payment.issuerSnapshot ?? invoice.issuerSnapshot) ?
      issuerPdfFields(payment.issuerSnapshot ?? invoice.issuerSnapshot) : []),
    ['Invoice number', text(invoice.invoiceNumber)],
    ['Patient', text(invoice.snapshot.patientName, 'patient name')],
    ['Department', text(invoice.snapshot.departmentName, 'department name')],
    ['Appointment (UTC)', day(invoice.snapshot.appointmentDate)],
    ['Payment date (UTC)', day(payment.paymentDate)],
    ['Payment method', text(payment.method)],
    ['Payment status', text(payment.status)],
    ...(!invoice.patientCopy ? [[ 'Recorded by', payment.recordedByName ? pdfIssuerText(payment.recordedByName) :
      payment.recorder?.name ? text(payment.recorder.name) : 'Unavailable' ]] : []),
    ...(!invoice.patientCopy && payment.transactionReference ? [['Transaction reference', text(payment.transactionReference)]] : []),
  ]);
  layout.table(null, [
    { heading: 'Recorded payment', width: 371 },
    { heading: 'Amount', width: 140, align: 'right' },
  ], [['Amount received in ' + text(payment.currency), money(payment.amountPaise)]], { summary: true });
  if (!invoice.patientCopy && payment.remarks) {
    layout.section('Remarks');
    layout.paragraph(text(payment.remarks));
  }
  layout.paragraph('This computer-generated receipt acknowledges the payment recorded in MediFlow. Verify any external bank, card or UPI transaction with the payment provider.');
  layout.footer();
}

module.exports = { layoutInvoice, layoutReceipt, UnsupportedPdfTextError };
