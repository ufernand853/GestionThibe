const { Schema, model } = require('mongoose');

const scaleRowSchema = new Schema({
  color: { type: String, default: '' },
  size: { type: String, default: '' },
  units: { type: Number, required: true, min: 0 }
}, { _id: false });

const configurationSchema = new Schema({
  mode: { type: String, enum: ['simple', 'scale', 'manual'], required: true },
  unitsPerBox: { type: Number, required: true, min: 1 },
  safetyStock: { type: Number, required: true, min: 0 },
  lowStockThreshold: { type: Number, required: true, min: 0 },
  scale: { type: [scaleRowSchema], default: [] }
}, { _id: false });

const historyEntrySchema = new Schema({
  revision: { type: Number, required: true, min: 1 },
  config: { type: configurationSchema, default: null },
  at: { type: Date, required: true },
  by: { type: String, required: true }
}, { _id: false });

const ruleSchema = new Schema({
  scope: { type: String, enum: ['groups', 'items'], required: true },
  targetId: { type: Schema.Types.ObjectId, required: true },
  revision: { type: Number, required: true, min: 1 },
  config: { type: configurationSchema, default: null },
  history: { type: [historyEntrySchema], default: [] }
}, { timestamps: true, versionKey: false });

ruleSchema.index({ scope: 1, targetId: 1 }, { unique: true });

module.exports = model('StockDistributionRule', ruleSchema);
