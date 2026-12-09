import { Schema, model, Document, Types } from 'mongoose';
import bcrypt from 'bcryptjs';

export interface IDatosFinancieros {
  banco?: string;
  tipoCuenta?: string;
  numeroCuenta?: string;
  titular?: string;
  telefonoDeUna?: string;
  qrDeUnaUrl?: string;
}

export interface IUser extends Document {
  _id: Types.ObjectId;
  nombre: string;
  email: string;
  passwordHash: string;
  rol: 'user' | 'admin';
  cedula?: string;
  cedulaFrontalUrl?: string;
  cedulaPosteriorUrl?: string;
  cedulaVerificada: boolean;
  telefono?: string;
  direccionZona?: string;
  reputacionPromedio: number;
  reputacionCantidad?: number;
  activo: boolean;
  datosFinancieros?: IDatosFinancieros;
  estadoSuscripcion: 'inactiva' | 'activa' | 'vencida';
  fechaInicioSuscripcion?: Date;
  fechaFinSuscripcion?: Date;
  limiteHerramientasBase: number;
  herramientasExtras: number;
  createdAt: Date;
  updatedAt: Date;
  comparePassword(candidatePassword: string): Promise<boolean>;
}

const UserSchema = new Schema<IUser>(
  {
    nombre: {
      type: String,
      required: [true, 'El nombre es obligatorio'],
      trim: true
    },
    email: {
      type: String,
      required: [true, 'El email es obligatorio'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/\S+@\S+\.\S+/, 'Por favor ingrese un correo electrónico válido']
    },
    passwordHash: {
      type: String,
      required: [true, 'La contraseña es obligatoria'],
      select: false
    },
    rol: {
      type: String,
      enum: ['user', 'admin'],
      default: 'user'
    },
    cedula: {
      type: String,
      trim: true,
      sparse: true,
      immutable: true
    },
    cedulaFrontalUrl: {
      type: String,
      select: false,
      immutable: true,
      default: ''
    },
    cedulaPosteriorUrl: {
      type: String,
      select: false,
      immutable: true,
      default: ''
    },
    cedulaVerificada: {
      type: Boolean,
      default: true
    },
    telefono: {
      type: String,
      trim: true
    },
    direccionZona: {
      type: String,
      trim: true,
      default: 'Comunidad Central'
    },
    datosFinancieros: {
      banco: { type: String, default: 'Banco Pichincha' },
      tipoCuenta: { type: String, default: 'Cuenta de Ahorros' },
      numeroCuenta: { type: String, default: '' },
      titular: { type: String, default: '' },
      telefonoDeUna: { type: String, default: '' },
      qrDeUnaUrl: { type: String, default: '' }
    },
    reputacionCantidad: { type: Number, select: false },
    reputacionPromedio: {
      type: Number,
      default: 5.0,
      min: 0,
      max: 5
    },
    activo: {
      type: Boolean,
      default: true
    },
    estadoSuscripcion: {
      type: String,
      enum: ['inactiva', 'activa', 'vencida'],
      default: 'inactiva'
    },
    fechaInicioSuscripcion: {
      type: Date
    },
    fechaFinSuscripcion: {
      type: Date
    },
    limiteHerramientasBase: {
      type: Number,
      default: 5
    },
    herramientasExtras: {
      type: Number,
      default: 0
    }
  },
  {
    timestamps: true
  }
);

UserSchema.methods.comparePassword = async function (candidatePassword: string): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.passwordHash);
};

export const User = model<IUser>('User', UserSchema);

