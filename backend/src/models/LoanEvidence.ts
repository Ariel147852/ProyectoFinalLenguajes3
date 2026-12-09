import { model, Schema } from 'mongoose';

const schema = new Schema({
  loanId: { type: Schema.Types.ObjectId, required: true, index: true },
  authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  action: { type: String, enum: ['deliver', 'return'], required: true },
  mime: { type: String, required: true },
  photo: { type: Buffer, required: true, select: false }
}, { timestamps: true });

export const LoanEvidence = model('LoanEvidence', schema);
