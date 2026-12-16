const { Schema, model, Types } = require('mongoose');

const dashboardPreferencesSchema = new Schema(
  {
    manualAttentionIds: { type: [String], default: [] }
  },
  { _id: false }
);

const preferencesSchema = new Schema(
  {
    dashboard: { type: dashboardPreferencesSchema, default: () => ({}) }
  },
  { _id: false }
);

const userSchema = new Schema(
  {
    username: { type: String, required: true, trim: true, unique: true },
    email: { type: String, required: true, trim: true, lowercase: true, unique: true },
    passwordHash: { type: String, required: true },
    role: { type: Types.ObjectId, ref: 'Role', required: true },
    canEditItems: { type: Boolean, default: false },
    canViewDepositRequestHistory: { type: Boolean, default: false },
    canModifyQuantities: { type: Boolean, default: true },
    localSaleEnabled: { type: Boolean, default: false },
    localSaleAllLocations: { type: Boolean, default: false },
    localSaleLocation: { type: Types.ObjectId, ref: 'Location', default: null },
    status: { type: String, enum: ['active', 'disabled'], default: 'active' },
    lastLoginAt: { type: Date, default: null },
    preferences: { type: preferencesSchema, default: () => ({}) }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

module.exports = model('User', userSchema);
