const PDFDocument = require('pdfkit');
const { setImmediate: yieldTurn } = require('node:timers/promises');
const { AnalyticsError } = require('../analytics/common');
const { MAX_REPORT_ROWS, MAX_CELL_BYTES, sizeError } = require('./reportDocument');
const { issuerPdfFields } = require('../settings/hospitalIssuer');

const MAX_PDF_PAGES = 160;
const MAX_PDF_BYTES = 8 * 1024 * 1024;
const left = 38;
const width = 519;
const bottom = 779;
const ink = '#102A43';
const muted = '#455A70';
const teal = '#0F766E';
const border = '#DCE7E7';
const shade = '#F0F7F7';
const options = { lineGap: 2 };
const unsupportedGlyph = /[^\n\x20-\x7e\u00a0-\u00ac\u00ae-\u00ffƒ–—‘’‚“”„†‡•…€‰‹›ˆ™Œœ˜ŠšŸŽž]/u;
const indian = new Intl.NumberFormat('en-IN');

function pdfText(value = '') {
  if (typeof value !== 'string') throw new Error('Invalid report text.');
  if (Buffer.byteLength(value, 'utf8') > MAX_CELL_BYTES) throw sizeError();
  const text = value.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  if (unsupportedGlyph.test(text)) {
    throw new AnalyticsError(422, 'Some report text cannot be displayed by the PDF font. Export CSV to preserve the full text.');
  }
  return text;
}

function displayValue(row) {
  if (row.availability === 'Unavailable') return 'Unavailable';
  if (row.unit === 'INR' && row.numeric) {
    if (!/^\d+\.\d{2}$/.test(row.value)) throw new Error('Invalid exact INR value.');
    const [whole, cents] = row.value.split('.');
    return `INR ${indian.format(BigInt(whole))}.${cents}`;
  }
  if (row.unit === 'percent' && row.numeric) return row.value + '%';
  return pdfText(row.value || (row.unit === 'diagnostic' ? 'None' : ''));
}

// Select only projected rows. Presentation keys have no effect on CSV.
const summaries = {
  overview: [
    ['Patient directory', 'active', 'Active patient profiles'], ['Doctor directory', 'active', 'Active doctors'],
    ['Selected appointment activity', 'scheduled', 'Scheduled appointments'], ['Current financial snapshot', 'totalOutstandingPaise', 'Collectible outstanding'],
    ['Current stock and alerts', 'valuation.usableCostPaise', 'Usable stock value'], ['Selected financial activity', 'collectedPaise', 'Period collections'],
  ],
  patients: [
    ['Patient directory', 'total', 'Registered profiles'], ['Patient directory', 'active', 'Active profiles'], ['Patient directory', 'archived', 'Archived profiles'],
    ['Patient activity', 'registrations', 'Registrations'], ['Patient activity', 'archiveEvents', 'Recorded Archive events'],
    ['Patient activity', 'reactivateEvents', 'Recorded Reactivate events'],
  ],
  appointments: [
    ['Appointment activity', 'booked', 'Appointments booked'], ['Appointment activity', 'scheduled', 'Scheduled appointments'],
    ['Appointment activity', 'completed', 'Currently Completed'], ['Appointment activity', 'completionRate.percentage', 'Completion rate'],
    ['Appointment activity', 'cancellationRate.percentage', 'Cancellation rate'],
  ],
  'clinical-activity': [
    ['Doctor directory', 'total', 'Doctor profiles'], ['Department directory', 'total', 'Departments'],
    ['Clinical workload', 'scheduled', 'Scheduled workload'], ['Clinical workload', 'completed', 'Currently Completed'],
    ['Clinical workload', 'distinctPatients', 'Distinct patient references'],
  ],
  financial: [
    ['Current financial snapshot', 'totalBilledPaise', 'All-time Issued value'], ['Current financial snapshot', 'totalCollectedPaise', 'All-time collections'],
    ['Current financial snapshot', 'totalOutstandingPaise', 'Collectible outstanding'], ['Current financial snapshot', 'collectionRatePercent', 'All-time collection rate'],
    ['Selected financial activity', 'billedPaise', 'Period Issued value'], ['Selected financial activity', 'collectedPaise', 'Period collections'],
  ],
  inventory: [
    ['Current inventory snapshot', 'valuation.physicalCostPaise', 'Physical acquisition value'],
    ['Current inventory snapshot', 'valuation.usableCostPaise', 'Usable acquisition value'],
    ['Current inventory snapshot', 'valuation.unavailableCostPaise', 'Unavailable acquisition value'],
    ['Current inventory snapshot', 'lowStockItemCount', 'Low-stock items'], ['Selected stock activity', 'logicalOperationCount', 'Logical operations'],
    ['Selected stock activity', 'movementCount', 'Batch movements'],
  ],
};
const charts = {
  overview: ['Scheduled outcomes', 'Current outcomes of scheduled appointments'],
  patients: ['Recorded gender', 'Current recorded gender'],
  appointments: ['Scheduled outcomes', 'Current outcomes of scheduled appointments'],
  'clinical-activity': ['Clinical workload', 'Scheduled and currently Completed appointments', ['scheduled', 'completed']],
  financial: ['Payment methods', 'Successful collections by payment method', ['amountPaise']],
  inventory: ['Inventory categories', 'Physical acquisition cost by category', ['valuation.physicalCostPaise']],
};

function pdfLimit() {
  return new AnalyticsError(413, 'The report exceeds the PDF page, row or byte limits. Choose a shorter range or export CSV.');
}

function createLayout(doc, report, maxPages, issuer) {
  let y = 0;
  let pageNumber = 0;
  const style = (size, bold, color) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
  const measure = (text, w, size = 9, bold = false) =>
    style(size, bold, ink).heightOfString(text, { ...options, width: w });
  function write(text, x, top, w, { size = 9, bold = false, color = ink, align = 'left' } = {}) {
    style(size, bold, color).text(text, x, top, { ...options, width: w, align });
  }
  function rule(top) {
    doc.strokeColor(border).lineWidth(0.7).moveTo(left, top).lineTo(left + width, top).stroke();
  }
  function page() {
    if (++pageNumber > maxPages) throw pdfLimit();
    doc.addPage();
    doc.rect(left, 34, 4, 20).fill(teal);
    write('MediFlow', left + 12, 35, 170, { size: 17, bold: true });
    write('ANALYTICS REPORTS', left + width - 142, 41, 142, { size: 9, bold: true, align: 'right', color: teal });
    rule(65);
    rule(796);
    write('Confidential administrative report', left, 805, 300, { size: 8, color: muted });
    write('Page ' + pageNumber, left + width - 80, 805, 80, { size: 8, align: 'right', color: muted });
    if (pageNumber > 1) write(pdfText(report.title), left, 75, width, { size: 10, bold: true, color: muted });
    y = pageNumber === 1 ? 82 : 97;
  }
  function cover() {
    write(pdfText(report.title), left, y, width, { size: 28, bold: true });
    y += 39;
    write(pdfText(`${report.from} to ${report.to}  |  ${report.interval.toUpperCase()}  |  inclusive UTC dates`), left, y, width, { size: 11, color: teal, bold: true });
    y += 18;
    write(pdfText('Generated at ' + report.generatedAt + '  |  UTC'), left, y, width, { color: muted });
    y += 14;
    write(pdfText('Effective UTC: ' + report.start + ' to ' + report.end + ' (exclusive end)'), left, y, width, { size: 8, color: muted });
    y += 21;
    const contact = issuerPdfFields(issuer);
    if (contact.length > 1 || contact[0][1] !== 'MediFlow') {
      for (const [label, value] of contact) {
        const line = label + ': ' + value;
        const height = measure(line, width, 9) + 3;
        if (y + height > bottom) page();
        write(line, left, y, width, { size: 9, color: muted });
        y += height;
      }
      y += 10;
    }
    write('Report summary', left, y, width, { size: 13, bold: true });
    y += 20;
    const cards = (summaries[report.type] ?? []).flatMap(([title, key, name]) => {
      const row = report.sections.find((section) => section.title === title)?.rows.find((entry) => entry.key === key);
      return row ? [{ name, value: displayValue(row), population: pdfText(row.population) }] : [];
    });
    const cardWidth = (width - 16) / 3;
    for (let i = 0; i < cards.length; i += 3) {
      const current = cards.slice(i, i + 3);
      const height = Math.max(...current.map(({ name, value }) =>
        measure(name, cardWidth - 18, 8, true) + measure(value, cardWidth - 18, 11, true))) + 32;
      current.forEach(({ name, value, population }, index) => {
        const x = left + index * (cardWidth + 8);
        doc.roundedRect(x, y, cardWidth, height, 5).fill(shade);
        write(name, x + 9, y + 7, cardWidth - 18, { size: 8, bold: true, color: muted });
        write(value, x + 9, y + 10 + measure(name, cardWidth - 18, 8, true), cardWidth - 18, { size: 11, bold: true });
        write(population, x + 9, y + height - 15, cardWidth - 18, { size: 8, color: muted });
      });
      y += height + 7;
    }
    y += 8;
  }
  function chart() {
    const spec = charts[report.type];
    if (!spec) return;
    const [section, title, keys] = spec;
    const rows = (report.sections.find((item) => item.title === section)?.rows ?? [])
      .filter((row) => !keys || keys.includes(row.key));
    if (rows.length > 8) throw pdfLimit();
    write(title, left, y, width, { size: 13, bold: true });
    y += 19;
    const max = Math.max(0, ...rows.filter((row) => row.numeric).map((row) => Number(row.value)));
    if (max === 0) {
      write(rows.some((row) => row.availability) ? 'No positive known chart values; see the detail tables.' : 'No positive values in this distribution.', left, y, width, { color: muted });
      y += 24;
      return;
    }
    for (const row of rows) {
      const name = pdfText(row.group || row.metric);
      const height = Math.max(18, measure(name, 142) + 3);
      if (y + height > bottom) throw pdfLimit();
      write(name, left, y, 142);
      if (row.numeric) {
        doc.roundedRect(left + 150, y + 3, 225, 6, 2).fill(shade);
        const w = 225 * Number(row.value) / max;
        if (w > 0) doc.rect(left + 150, y + 3, w, 6).fill(teal);
      }
      write(displayValue(row), left + 382, y, 137, { bold: true, align: 'right' });
      y += height;
    }
    y += 12;
  }

  function table(section, number, check) {
    const prose = ['Metric definitions', 'Report limitations'].includes(section.title);
    const columns = prose ? [235, 284] : [239, 151, 129];
    const labels = prose ? ['Definition and context', 'Explanation'] : ['Metric', 'Value', 'Unit and date basis'];
    const title = number + '. ' + pdfText(section.title);
    let group = null;
    let firstOnPage = true;
    function band(text) {
      const h = measure(text, width - 16, 9, true) + 10;
      doc.rect(left, y, width, h).fill(shade);
      write(text, left + 8, y + 5, width - 16, { bold: true, color: teal });
      y += h;
    }
    function heading(continued) {
      write(title + (continued ? ' (continued)' : ''), left, y, width, { size: 13, bold: true });
      y += 20;
      doc.rect(left, y, width, 19).fill(ink);
      let x = left;
      labels.forEach((label, i) => {
        write(label, x + 7, y + 4, columns[i] - 14, { size: 8, bold: true, color: '#FFFFFF' });
        x += columns[i];
      });
      y += 19;
    }
    function row(entry, index) {
      check();
      const caption = prose ? '' : pdfText([entry.bucket, entry.start && `${entry.start} to ${entry.end} (exclusive)`, entry.group, entry.population].filter(Boolean).join('  |  '));
      const context = pdfText([entry.unit, entry.dateBasis].filter(Boolean).join('\n'));
      const cells = prose
        ? [pdfText([entry.group, entry.metric, entry.population, context].filter(Boolean).join('\n')), displayValue(entry)]
        : [pdfText(entry.metric.replace(/^Metrics \/ /, '')), displayValue(entry), context];
      const height = Math.max(20, ...cells.map((cell, i) => measure(cell, columns[i] - 14, i === 2 ? 8 : 9, i === 1 && !prose) + 10));
      const bandHeight = caption ? measure(caption, width - 16, 9, true) + 10 : 0;
      if (height + bandHeight + 39 > bottom - 97) throw pdfLimit();
      if (y + height + (group !== caption || firstOnPage ? bandHeight : 0) + (firstOnPage ? 39 : 0) > bottom) {
        page();
        firstOnPage = true;
      }
      if (firstOnPage) heading(index > 0);
      if (caption && (group !== caption || firstOnPage)) band(caption);
      if (index % 2 === 0) doc.rect(left, y, width, height).fill('#F7FAFC');
      let x = left;
      cells.forEach((cell, i) => {
        write(cell, x + 7, y + 5, columns[i] - 14, {
          size: i === 2 ? 8 : 9, bold: i === 1 && !prose, align: i === 1 && entry.numeric && !prose ? 'right' : 'left', color: i === 2 ? muted : ink,
        });
        x += columns[i];
      });
      y += height;
      group = caption;
      firstOnPage = false;
    }
    function finish() {
      if (firstOnPage) {
        if (y + 62 > bottom) page();
        heading(false);
        write('No rows for this section.', left + 7, y + 5, width - 14, { color: muted });
        y += 20;
      }
      rule(y);
      y += 15;
    }
    return { row, finish };
  }
  return { page, cover, chart, table };
}

async function renderReportPdf(report, check = () => {}, { maxPages = MAX_PDF_PAGES, maxBytes = MAX_PDF_BYTES, issuer } = {}) {
  check();
  const doc = new PDFDocument({
    size: 'A4', margin: 0, autoFirstPage: false,
    info: { Title: 'MediFlow ' + pdfText(report.title), Author: 'MediFlow', CreationDate: new Date(report.generatedAt) },
  });
  let bytes = 0, overflow = false, count = 0;
  const chunks = [];
  const output = new Promise((resolve, reject) => {
    doc.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        overflow = true;
        doc.destroy(pdfLimit());
      } else chunks.push(chunk);
    });
    doc.once('end', () => resolve(Buffer.concat(chunks, bytes)));
    doc.once('error', reject);
  });
  // The stream can fail while the cooperative layout is between turns.
  output.catch(() => {});
  try {
    const layout = createLayout(doc, report, maxPages, issuer);
    layout.page();
    layout.cover();
    layout.chart();
    for (const [index, section] of report.sections.entries()) {
      check();
      const table = layout.table(section, index + 1, check);
      for (const [i, row] of section.rows.entries()) {
        if (++count > MAX_REPORT_ROWS || overflow) throw pdfLimit();
        table.row(row, i);
        if (count % 24 === 0) await yieldTurn();
      }
      table.finish();
    }
    check();
    doc.end();
    const pdf = await output;
    check();
    return pdf;
  } catch (error) {
    doc.destroy();
    throw error;
  }
}

module.exports = { renderReportPdf, displayValue, pdfText, MAX_PDF_PAGES, MAX_PDF_BYTES };
