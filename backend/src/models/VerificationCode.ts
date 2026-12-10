import { Schema, model, Document } from 'mongoose';

export interface IVerificationCode extends Document {
  email: string;
  codeHash?: string;
  requestTokenHash?: string;
  registrationTokenHash?: string;
  verified: boolean;
  failedAttempts: number;
  deliveryStatus: 'pending' | 'sent' | 'failed';
  deliveryError?: string;
  sendCount: number;
  sendWindowStartedAt: Date;
  lastSentAt: Date;
  expiresAt: Date;
  createdAt: Date;
}

const VerificationCodeSchema = new Schema<IVerificationCode>(
  {
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true
    },
    codeHash: {
      type: String,
      select: false
    },
    requestTokenHash: {
      type: String,
      select: false
    },
    registrationTokenHash: {
      type: String,
      select: false
    },
    verified: {
      type: Boolean,
      default: false
    },
    failedAttempts: { type: Number, default: 0, min: 0, max: 5 },
    deliveryStatus: { type: String, enum: ['pending', 'sent', 'failed'], default: 'pending' },
    deliveryError: { type: String, select: false },
    sendCount: { type: Number, default: 0, min: 0 },
    sendWindowStartedAt: { type: Date, required: true },
    lastSentAt: { type: Date, required: true },
    expiresAt: {
      type: Date,
      required: true,
      index: { expires: 0 } // Expira automáticamente en MongoDB
    }
  },
  {
    timestamps: true
  }
);

VerificationCodeSchema.index({ email: 1 });

export const VerificationCode = model<IVerificationCode>('VerificationCode', VerificationCodeSchema);
