const { recordActivity } = require('./recordActivity');

// Keep call sites free of arbitrary summary or request-body metadata.
function recordMutation(actor, module, action, type, id, session) {
  return recordActivity({ actor, module, action, entity: { type, id } }, { session });
}

module.exports = { recordMutation };
