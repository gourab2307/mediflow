// In-memory evaluator for the subset of MongoDB operations used by aggregation tests.
// It checks the route's aggregation expressions against fixtures without a database.
function read(doc, path) {
  const [key, ...rest] = path.split('.');
  if (Array.isArray(doc) && !/^\d+$/.test(key)) return doc.map((value) => read(value, path));
  const value = doc?.[key];
  return rest.length ? read(value, rest.join('.')) : value;
}

function comparable(value) {
  if (value instanceof Date) return value.getTime();
  if (value?._bsontype) return value.toString();
  if (value && typeof value === 'object') return JSON.stringify(value);
  return value;
}

function compare(left, right) {
  const a = comparable(left);
  const b = comparable(right);
  if (Number.isNaN(a) || Number.isNaN(b)) return Number.isNaN(a) ? (Number.isNaN(b) ? 0 : -1) : 1;
  if (a == null || b == null) return (a != null) - (b != null);
  return (a > b) - (a < b);
}

function expression(spec, doc) {
  if (typeof spec === 'string' && spec.startsWith('$')) return read(doc, spec.slice(1));
  if (!spec || typeof spec !== 'object' || spec instanceof Date || spec._bsontype) return spec;
  if (Array.isArray(spec)) return spec.map((value) => expression(value, doc));
  const [[op, arg]] = Object.entries(spec);
  if (!op.startsWith('$')) return Object.fromEntries(Object.entries(spec).map(([key, value]) => [key, expression(value, doc)]));
  if (op === '$substrCP') return Array.from(expression(arg[0], doc)).slice(arg[1], arg[1] + arg[2]).join('');
  if (op === '$dateToString') return expression(arg.date, doc).toISOString().slice(0, arg.format === '%Y-%m' ? 7 : 10);
  if (op === '$not') return !expression(arg[0], doc);
  if (op === '$isNumber') return typeof expression(arg, doc) === 'number';
  if (op === '$dateTrunc') {
    const date = new Date(expression(arg.date, doc));
    date.setUTCHours(0, 0, 0, 0);
    if (arg.unit === 'week') date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    if (arg.unit === 'month') date.setUTCDate(1);
    return date;
  }
  if (op === '$toDecimal' || op === '$toLong') return BigInt(expression(arg, doc));
  if (op === '$toDouble') return Number(expression(arg, doc));
  if (op === '$trunc') return Math.trunc(expression(arg, doc));
  if (op === '$type') {
    const value = expression(arg, doc);
    if (value === undefined) return 'missing';
    if (value === null) return 'null';
    if (value instanceof Date) return 'date';
    if (value?._bsontype === 'ObjectId') return 'objectId';
    if (typeof value === 'boolean') return 'bool';
    if (typeof value === 'number') return 'double';
    return typeof value;
  }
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
    case '$eq': return comparable(a) === comparable(b) ||
      (['number', 'bigint'].includes(typeof a) && ['number', 'bigint'].includes(typeof b) && compare(a, b) === 0);
    case '$ne': return !expression({ $eq: arg }, doc);
    case '$gte': return compare(a, b) >= 0;
    case '$gt': return compare(a, b) > 0;
    case '$lt': return compare(a, b) < 0;
    case '$lte': return compare(a, b) <= 0;
    case '$and': return values.every(Boolean);
    case '$or': return values.some(Boolean);
    case '$multiply': return BigInt(a) * BigInt(b);
    case '$subtract': return BigInt(a) - BigInt(b);
    case '$max': return compare(a, b) >= 0 ? a : b;
    case '$min': return compare(a, b) <= 0 ? a : b;
    default: throw new Error('Unsupported test expression: ' + op);
  }
}

function project(doc, fields) {
  const result = fields._id === 0 ? {} : { _id: doc._id };
  for (const [path, rule] of Object.entries(fields)) {
    if (rule === 0) continue;
    const value = rule === 1 ? read(doc, path) : expression(rule, doc);
    if (value === undefined) continue;
    const [key, ...rest] = path.split('.');
    if (rest.length) result[key] = { ...result[key], [rest[0]]: value };
    else result[key] = value;
  }
  return result;
}

function matches(doc, filter) {
  return Object.entries(filter).every(([path, condition]) => {
    if (path === '$expr') return Boolean(expression(condition, doc));
    if (path === '$and') return condition.every((branch) => matches(doc, branch));
    if (path === '$or') return condition.some((branch) => matches(doc, branch));
    const value = read(doc, path);
    if (condition instanceof RegExp) return typeof value === 'string' && condition.test(value);
    if (condition?._bsontype === 'ObjectId') return compare(value, condition) === 0;
    if (!condition || typeof condition !== 'object') return compare(value, condition) === 0;
    return Object.entries(condition).every(([op, operand]) => {
      if (op === '$type') return expression({ $type: '$' + path }, doc) === operand;
      if (op === '$exists') return (value !== undefined) === operand;
      if (op === '$in') return operand.some((candidate) => compare(value, candidate) === 0);
      if (op === '$ne') return compare(value, operand) !== 0;
      if (op === '$gte') return compare(value, operand) >= 0;
      if (op === '$gt') return compare(value, operand) > 0;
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
      } else if (Object.hasOwn(accumulator, '$min') || Object.hasOwn(accumulator, '$max')) {
        const isMin = Object.hasOwn(accumulator, '$min');
        const value = expression(accumulator[isMin ? '$min' : '$max'], row);
        if (value != null && (result[field] == null || (isMin ? compare(value, result[field]) < 0 : compare(value, result[field]) > 0))) result[field] = value;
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
      case '$unset': return current.map((doc) => {
        const result = { ...doc };
        for (const field of Array.isArray(spec) ? spec : [spec]) delete result[field];
        return result;
      });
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
      case '$skip': return current.slice(spec);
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
