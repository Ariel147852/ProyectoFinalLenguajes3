import { model, Schema } from 'mongoose';

const schema = new Schema({
  actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  action: { type: String, required: true },
  subject: { type: String, required: true },
  detail: String
}, { timestamps: true });

schema.index({ createdAt: -1 });
export const AdminAudit = model('AdminAudit', schema);
