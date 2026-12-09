import { Schema, model, Document, Types } from 'mongoose';

export interface IReview extends Document {
  _id: Types.ObjectId;
  prestamoId: Types.ObjectId;
  emisorId: Types.ObjectId;
  receptorId: Types.ObjectId;
  calificacion: number;
  comentario: string;
  workflow?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const ReviewSchema = new Schema<IReview>(
  {
    prestamoId: {
      type: Schema.Types.ObjectId,
      ref: 'Loan',
      required: true
    },
    emisorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    receptorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    calificacion: {
      type: Number,
      required: true,
      min: 1,
      max: 5
    },
    workflow: Boolean,
    comentario: {
      type: String,
      default: '',
      trim: true
    }
  },
  {
    timestamps: true
  }
);

ReviewSchema.index({ receptorId: 1 });
ReviewSchema.index({ prestamoId: 1, emisorId: 1 }, { unique: true, partialFilterExpression: { workflow: true } });

export const Review = model<IReview>('Review', ReviewSchema);

