import { Schema, model } from 'mongoose';

const schema = new Schema({
  accountId: { type: Schema.Types.ObjectId, required: true },
  toolId: { type: Schema.Types.ObjectId, required: true }
}, { timestamps: true });

schema.index({ accountId: 1, toolId: 1 }, { unique: true });
export const Favorite = model('Favorite', schema);
