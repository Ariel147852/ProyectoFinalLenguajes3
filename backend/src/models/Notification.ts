import { Schema, model } from 'mongoose';

const schema = new Schema({
  accountId: { type: Schema.Types.ObjectId, required: true },
  eventKey: { type: String, required: true },
  loanId: Schema.Types.ObjectId,
  targetUserId: Schema.Types.ObjectId,
  targetName: String,
  kind: { type: String, enum: ['loan', 'message', 'reminder'], required: true },
  text: { type: String, required: true },
  readAt: Date
}, { timestamps: true });

schema.index({ accountId: 1, eventKey: 1 }, { unique: true });
schema.index({ accountId: 1, createdAt: -1, _id: -1 });
schema.index({ accountId: 1, readAt: 1 });

export const Notification = model('Notification', schema);
