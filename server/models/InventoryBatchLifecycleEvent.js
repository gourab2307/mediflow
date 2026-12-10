const mongoose = require('mongoose');

const inventoryBatchLifecycleEventSchema = new mongoose.Schema(
  {
    batch: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryBatch', required: true, immutable: true },
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryItem', required: true, immutable: true },
    actedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    action: { type: String, enum: ['Quarantine', 'Release'], required: true, cast: false, immutable: true },
    reason: { type: String, required: true, trim: true, maxlength: 500, cast: false, immutable: true },
    recordedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
      cast: false,
      immutable: true,
      validate: {
        validator: (date) => Number.isFinite(date.getTime()),
        message: 'Recording time must be a valid date.',
      },
    },
  },
  { timestamps: true }
);

inventoryBatchLifecycleEventSchema.index({ batch: 1, recordedAt: -1, _id: -1 });
inventoryBatchLifecycleEventSchema.index({ recordedAt: -1, _id: -1 });

module.exports = mongoose.model('InventoryBatchLifecycleEvent', inventoryBatchLifecycleEventSchema);
