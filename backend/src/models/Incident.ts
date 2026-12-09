import { model, Schema } from 'mongoose';

const schema = new Schema({
  loanId: { type: Schema.Types.ObjectId, ref: 'Loan', index: true },
  toolId: { type: Schema.Types.ObjectId, ref: 'Tool' },
  authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: ['damage', 'loss', 'publication'], required: true },
  detail: { type: String, required: true, maxlength: 1000 },
  resolvedAt: Date,
  resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

schema.index({ toolId: 1, authorId: 1 }, { unique: true, partialFilterExpression: { kind: 'publication', resolvedAt: null } });

export const Incident = model('Incident', schema);
