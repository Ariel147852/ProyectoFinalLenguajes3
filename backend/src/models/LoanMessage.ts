import { model, Schema } from 'mongoose';

const schema = new Schema({
  loanId: { type: Schema.Types.ObjectId, ref: 'Loan', required: true },
  senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  recipientId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  text: { type: String, trim: true, maxlength: 2000, default: '' },
  tipoContenido: { type: String, enum: ['texto', 'imagen', 'video', 'audio', 'archivo'], default: 'texto' },
  clientId: String,
  filename: String,
  reply: { type: new Schema({ messageId: Schema.Types.ObjectId, excerpt: String }, { _id: false }) },
  location: { type: new Schema({ lat: Number, lng: Number }, { _id: false }) },
  mediaUrl: { type: String, select: false },
  read: { type: Boolean, default: false }
}, { timestamps: true });

schema.index({ loanId: 1, _id: 1 });
schema.index({ loanId: 1, senderId: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });
schema.index({ recipientId: 1, read: 1, loanId: 1 });
export const LoanMessage = model('LoanMessage', schema);
