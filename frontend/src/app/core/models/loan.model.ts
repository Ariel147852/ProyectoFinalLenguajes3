import { Tool } from './tool.model';
import { User } from './user.model';

export type LoanStatus =
  | 'pendiente'
  | 'aprobado'
  | 'rechazado'
  | 'en_curso'
  | 'devuelto'
  | 'cancelado';

export type LoanPaymentStatus =
  | 'pendiente_pago'
  | 'pendiente_validacion'
  | 'validado'
  | 'rechazado';

export interface Loan {
  _id: string;
  herramientaId: Tool | string;
  solicitanteId: User | string;
  propietarioId: User | string;
  fechaInicio: string;
  fechaFin: string;
  estado: LoanStatus;
  estadoPago?: LoanPaymentStatus;
  fechaLimitePago?: string;
  comprobantePagoUrl?: string;
  metodoPago?: 'deuna' | 'transferencia';
  numeroReferenciaPago?: string;
  fechaPagoSubido?: string;
  fechaPagoValidado?: string;
  fechaEntregaReal?: string;
  fechaDevolucionReal?: string;
  devolucionSolicitadaAt?: string;
  notasSolicitante?: string;
  notasPropietario?: string;
  timeline?: Array<{ state: LoanStatus; at: string; actorId?: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface BlockedDateRange {
  inicio: string;
  fin: string | null;
  estado: string;
}

export interface ToolAvailabilityResponse {
  herramientaId: string;
  fechasOcupadas: BlockedDateRange[];
}

