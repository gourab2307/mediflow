const { AnalyticsError } = require('../analytics/common');
const { MAX_REPORT_ROWS, MAX_CELL_BYTES, sizeError } = require('./reportDocument');

const MAX_CSV_BYTES = 2 * 1024 * 1024;
const header = ['section', 'group', 'bucket', 'start_utc', 'end_exclusive_utc', 'metric', 'unit', 'population', 'date_basis', 'value', 'availability'];
// Spreadsheet importers may skip Unicode spaces, controls and format characters.
const formulaPrefix = /^[\p{White_Space}\p{Cc}\p{Cf}]*[=+\-@]/u;
const leadingLineControl = /^[\p{White_Space}\p{Cc}\p{Cf}]*[\t\r\n]/u;
const sanitizeText = (value) => formulaPrefix.test(value) || leadingLineControl.test(value) ? "'" + value : value;
const escapeCsv = (value) => /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;

function renderCsv(document, check = () => {}, maxBytes = MAX_CSV_BYTES) {
  const lines = [];
  let bytes = 3;
  function write(cells, numeric = false) {
    check();
    if (lines.length > MAX_REPORT_ROWS) throw sizeError();
    const line = cells.map((cell, index) => {
      const value = cell ?? '';
      if (Buffer.byteLength(value, 'utf8') > MAX_CELL_BYTES) throw sizeError();
      if (numeric && index === 9) {
        if (!/^-?\d+(?:\.\d+)?$/.test(value)) throw new AnalyticsError(500, 'The export contains an invalid numeric value.');
        return value;
      }
      return escapeCsv(sanitizeText(value));
    }).join(',') + '\r\n';
    bytes += Buffer.byteLength(line, 'utf8');
    if (bytes > maxBytes) throw sizeError();
    lines.push(line);
  }

  write(header);
  for (const [metric, value] of Object.entries({
    'Report title': document.title, 'Report type': document.type, 'Generated at UTC': document.generatedAt,
    'From (inclusive UTC date)': document.from, 'To (inclusive UTC date)': document.to,
    'Reporting interval': document.interval, Timezone: document.timezone,
  })) write(['Report metadata', '', '', document.start, document.end, metric, '', '', '', value, '']);
  for (const section of document.sections) for (const row of section.rows) {
    write([section.title, row.group, row.bucket, row.start, row.end, row.metric, row.unit,
      row.population, row.dateBasis, row.value, row.availability], row.numeric);
  }
  return Buffer.from('\uFEFF' + lines.join(''), 'utf8');
}
module.exports = { renderCsv, sanitizeText, escapeCsv, MAX_CSV_BYTES };
