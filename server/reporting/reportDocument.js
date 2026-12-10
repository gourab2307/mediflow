const { AnalyticsError } = require('../analytics/common');

const MAX_REPORT_ROWS = 6000;
const MAX_CELL_BYTES = 4096;
const valuationField = /^(physical|usable|unavailable|quarantined|expired|missingExpiry|otherUnavailable)CostPaise$/;
const sizeError = () => new AnalyticsError(413, 'The report exceeds the export size limit. Choose a shorter range.');
const invalid = () => new AnalyticsError(500, 'The export report is incomplete or invalid.');
const read = (object, path) => path.split('.').reduce((row, key) => row?.[key], object);
const label = (path) => path.replace(/Paise$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('.', ' / ').replace(/^./, (first) => first.toUpperCase());

function approvedText(value) {
  if (typeof value !== 'string') throw invalid();
  if (Buffer.byteLength(value, 'utf8') > MAX_CELL_BYTES) throw sizeError();
  return value;
}

function metricValue(value, unit) {
  if (value === null) return { value: '', availability: 'Unavailable' };
  if (unit === 'boolean') {
    if (typeof value !== 'boolean') throw invalid();
    return { value: String(value) };
  }
  if (unit === 'code') return { value: approvedText(value) };
  if (unit === 'diagnostic') {
    if (!Array.isArray(value) || value.length > 7 || value.some((field) => typeof field !== 'string' || !valuationField.test(field))) throw invalid();
    return { value: value.map(label).join(', ') };
  }
  if (typeof value !== 'number' || !Number.isFinite(value) ||
      (unit === 'percent' ? value < 0 || value > 100 : !Number.isSafeInteger(value))) throw invalid();
  if (unit === 'INR') {
    if (value < 0) throw invalid();
    const paise = BigInt(value);
    return { value: (paise / 100n) + '.' + (paise % 100n).toString().padStart(2, '0'), numeric: true };
  }
  return { value: String(value), numeric: true };
}

function createReportDocument(definition, data, range, generatedAt, check = () => {}) {
  let rowCount = 0;
  const sections = [];
  function add(title, rows) {
    rowCount += rows.length;
    if (rowCount > MAX_REPORT_ROWS) throw sizeError();
    sections.push({ title, rows });
  }

  for (const spec of definition.sections) {
    check();
    const source = read(data, spec.path);
    if (source == null && spec.optional) continue;
    const collection = spec.limit !== undefined;
    if (collection && (!Array.isArray(source) || source.length > spec.limit)) throw sizeError();
    if (!collection && (!source || typeof source !== 'object')) throw invalid();
    const records = spec.trend ? [...source].sort((a, b) => a.period.localeCompare(b.period)) : collection ? source : [source];
    const rows = [];
    for (const record of records) {
      const group = spec.group ?? (spec.groupPath ? read(record, spec.groupPath) ??
        (spec.fallback && record[spec.fallback] === null ? 'Unattributed' : 'Directory name unavailable') : '');
      const bucket = spec.trend ? approvedText(record.period) : '';
      const start = spec.trend ? approvedText(record.effectiveStart) : '';
      const end = spec.trend ? approvedText(record.effectiveEndExclusive) : '';
      for (const field of spec.columns) {
        rows.push({ key: field.path, group: approvedText(group), bucket, start, end, metric: field.label || label(field.path), unit: field.unit,
          population: spec.path.startsWith('currentSnapshot') || /Categor|Recorded gender|Recorded age/.test(spec.title)
            ? 'Current snapshot' : spec.path.startsWith('dataQuality') || spec.title === 'Attribution diagnostics'
              ? 'Report diagnostics' : 'Selected reporting dates',
          dateBasis: field.dateBasis, ...metricValue(read(record, field.path), field.unit),
        });
      }
    }
    add(spec.title, rows);
  }
  add('Metric definitions', definition.definitions.map((metric) => ({
    group: metric.id, metric: metric.meaning, unit: metric.unit === 'paise' ? 'INR' : metric.unit, population: metric.scope,
    dateBasis: metric.dateBasis ? metric.sourceCollection + '.' + metric.dateBasis : '',
    value: [metric.numerator && ('Numerator: ' + metric.numerator + '. Denominator: ' + metric.denominator + '.'), metric.historicalLimitations].filter(Boolean).join(' '),
  })));
  add('Report limitations', definition.limitations.map((value) => ({ metric: 'Definition', value })));
  return {
    title: definition.title, type: definition.id, generatedAt: generatedAt.toISOString(),
    from: range.from, to: range.to, start: range.start.toISOString(), end: range.endExclusive.toISOString(),
    interval: range.interval, timezone: 'UTC', sections,
  };
}

module.exports = { createReportDocument, MAX_REPORT_ROWS, MAX_CELL_BYTES, sizeError };
