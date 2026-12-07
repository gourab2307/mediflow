// In-memory evaluator for the subset of MongoDB operations used by dashboard tests.
// It checks the route's aggregation expressions against fixtures without a database.
function read(doc, path) {
  const [key, ...rest] = path.split('.');
  if (Array.isArray(doc) && !/^\d+$/.test(key)) return doc.map((value) => read(value, path));
  const value = doc?.[key];
  return rest.length ? read(value, rest.join('.')) : value;
}

function comparable(value) {
  if (value instanceof Date) return value.getTime();
  if (value && typeof value === 'object') return value.toString();
  return value;
}

function compare(left, right) {
  const a = comparable(left);
  const b = comparable(right);
  if (a == null || b == null) return (a != null) - (b != null);
  return (a > b) - (a < b);
}

function expression(spec, doc) {
  if (typeof spec === 'string' && spec.startsWith('$')) return read(doc, spec.slice(1));
  if (!spec || typeof spec !== 'object') return spec;
  const [[op, arg]] = Object.entries(spec);
  if (op === '$dateTrunc') {
    const date = new Date(expression(arg.date, doc));
    date.setUTCHours(0, 0, 0, 0);
    if (arg.unit === 'month') date.setUTCDate(1);
    return date;
  }
  if (op === '$toDecimal' || op === '$toLong') return BigInt(expression(arg, doc));
  if (op === '$cond') return expression(expression(arg[0], doc) ? arg[1] : arg[2], doc);
  if (op === '$switch') {
    const matched = arg.branches.find((branch) => expression(branch.case, doc));
    return expression(matched?.then ?? arg.default, doc);
  }
  if (op === '$in') return arg[1].includes(expression(arg[0], doc));
  const values = arg.map((value) => expression(value, doc));
  const [a, b] = values;
  switch (op) {
    case '$ifNull': return a ?? b;
    case '$arrayElemAt': return a?.[b];
    case '$eq': return compare(a, b) === 0;
    case '$gte': return compare(a, b) >= 0;
    case '$gt': return compare(a, b) > 0;
    case '$and': return values.every(Boolean);
    case '$subtract': return BigInt(a) - BigInt(b);
    case '$max': return compare(a, b) >= 0 ? a : b;
    case '$min': return compare(a, b) <= 0 ? a : b;
    default: throw new Error('Unsupported test expression: ' + op);
  }
}

function project(doc, fields) {
  const result = { _id: doc._id };
  for (const path of Object.keys(fields)) {
    const value = read(doc, path);
    if (value === undefined) continue;
    const [key, ...rest] = path.split('.');
    if (rest.length) result[key] = { ...result[key], [rest[0]]: value };
    else result[key] = value;
  }
  return result;
}

function matches(doc, filter) {
  return Object.entries(filter).every(([path, condition]) => {
    const value = read(doc, path);
    if (!condition || typeof condition !== 'object') return compare(value, condition) === 0;
    return Object.entries(condition).every(([op, operand]) => {
      if (op === '$exists') return (value !== undefined) === operand;
      if (op === '$gte') return compare(value, operand) >= 0;
      if (op === '$lt') return compare(value, operand) < 0;
      throw new Error('Unsupported test filter: ' + op);
    });
  });
}

function group(rows, spec) {
  const groups = new Map();
  for (const row of rows) {
    const id = expression(spec._id, row);
    const key = comparable(id);
    if (!groups.has(key)) groups.set(key, { _id: id });
    const result = groups.get(key);
    for (const [field, accumulator] of Object.entries(spec)) {
      if (field === '_id') continue;
      if (Object.hasOwn(accumulator, '$sum')) {
        result[field] = (result[field] ?? 0n) + BigInt(expression(accumulator.$sum, row));
      } else if (Object.hasOwn(accumulator, '$first')) {
        if (!Object.hasOwn(result, field)) result[field] = expression(accumulator.$first, row);
      } else {
        throw new Error('Unsupported test accumulator: ' + field);
      }
    }
  }
  return [...groups.values()];
}

function runAnalyticsPipeline(rows, stages, collections) {
  return stages.reduce((current, stage) => {
    const [[op, spec]] = Object.entries(stage);
    switch (op) {
      case '$match': return current.filter((doc) => matches(doc, spec));
      case '$project': return current.map((doc) => project(doc, spec));
      case '$set':
        return current.map((doc) => ({
          ...doc,
          ...Object.fromEntries(Object.entries(spec).map(([key, value]) => [key, expression(value, doc)])),
        }));
      case '$lookup':
        return current.map((doc) => ({
          ...doc,
          [spec.as]: runAnalyticsPipeline(
            collections[spec.from].filter((foreign) => compare(read(doc, spec.localField), read(foreign, spec.foreignField)) === 0),
            spec.pipeline ?? [], collections
          ),
        }));
      case '$unwind': {
        const name = (spec.path ?? spec).slice(1);
        return current.flatMap((doc) => {
          const values = doc[name];
          return values.length ? values.map((value) => ({ ...doc, [name]: value }))
            : spec.preserveNullAndEmptyArrays ? [{ ...doc, [name]: undefined }] : [];
        });
      }
      case '$group': return group(current, spec);
      case '$sort':
        return [...current].sort((a, b) => {
          for (const [key, direction] of Object.entries(spec)) {
            const order = compare(read(a, key), read(b, key));
            if (order) return order * direction;
          }
          return 0;
        });
      case '$limit': return current.slice(0, spec);
      case '$count': return current.length ? [{ [spec]: current.length }] : [];
      case '$facet':
        return [Object.fromEntries(Object.entries(spec).map(([key, pipeline]) =>
          [key, runAnalyticsPipeline(current, pipeline, collections)]
        ))];
      default: throw new Error('Unsupported test stage: ' + op);
    }
  }, rows);
}

module.exports = { runAnalyticsPipeline };
