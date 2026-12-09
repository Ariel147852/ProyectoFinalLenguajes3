import { randomUUID } from 'crypto';
import { Tool } from '../models/Tool';
import { emitToAccount, notifyDataChanged } from '../config/socket';
import { notifyLoanParticipants } from './notificationService';
import { ILoan, Loan } from '../models/Loan';

const statusMessages: Record<ILoan['estado'], string> = {
  pendiente: 'Nueva solicitud de préstamo o reserva',
  aprobado: 'Préstamo o reserva aprobados',
  rechazado: 'Solicitud de préstamo o reserva rechazada',
  en_curso: 'Entrega registrada',
  devuelto: 'Devolución registrada',
  cancelado: 'Solicitud de préstamo o reserva cancelada'
};

export class ReservationConflict extends Error {}

export class LoanService {
  static async withReservationLock<T>(toolId: string, work: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    const now = new Date();
    const tool = await Tool.findOneAndUpdate({
      _id: toolId, activa: true,
      $or: [{ reservationLock: { $exists: false } }, { 'reservationLock.expiresAt': { $lte: now } }]
    }, { $set: { reservationLock: { token, expiresAt: new Date(now.getTime() + 60_000) } } }, { timestamps: false }).select('_id').lean();
    if (!tool) throw new ReservationConflict('La herramienta no está disponible o se está procesando otra solicitud. Intenta nuevamente.');
    try {
      return await work();
    } finally {
      await Tool.updateOne({ _id: toolId, 'reservationLock.token': token }, { $unset: { reservationLock: 1 } }, { timestamps: false })
        .catch(error => console.error('Error al liberar el bloqueo de la herramienta', error));
    }
  }

  static saveApproval(loan: ILoan): Promise<ILoan> {
    return this.withReservationLock(String(loan.herramientaId), async () => {
      if (await this.checkOverlap(String(loan.herramientaId), loan.fechaInicio, loan.fechaFin, loan.id)) {
        throw new ReservationConflict('La herramienta ya está reservada en parte del rango solicitado');
      }
      return loan.save();
    });
  }

  static publishChange(loan: ILoan): void {
    const borrower = String(loan.solicitanteId);
    const owner = String(loan.propietarioId);
    const text = loan.estado === 'pendiente' && loan.estadoPago === 'pendiente_validacion'
      ? 'Comprobante de préstamo recibido'
      : loan.estado === 'aprobado' && loan.estadoPago === 'validado' ? 'Reservación confirmada' : statusMessages[loan.estado];
    const key = loan.estado === 'pendiente' ? loan.estado + ':' + loan.estadoPago : loan.estado;
    void notifyLoanParticipants(loan, key, 'loan', text, loan.estado === 'pendiente')
      .catch(error => console.error('Error al guardar notificación de préstamo', error));
    const event = { loanId: String(loan._id), text };
    emitToAccount(owner, 'loan_status', event);
    if (loan.estado !== 'pendiente') emitToAccount(borrower, 'loan_status', event);
    notifyDataChanged('loans', { admins: true, users: [borrower, owner] });
    if (loan.estado !== 'pendiente') notifyDataChanged('availability');
  }

  /**
   * Convierte un string "YYYY-MM-DD" o Date a un objeto Date local a medianoche,
   * evitando desfaces por zona horaria UTC.
   */
  static parseDate(dateInput: string | Date): Date {
    if (dateInput instanceof Date) {
      return new Date(dateInput.getFullYear(), dateInput.getMonth(), dateInput.getDate());
    }
    if (typeof dateInput !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(dateInput)) return new Date(NaN);
    const [year, month, day] = dateInput.slice(0, 10).split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : new Date(NaN);
  }

  /**
   * Verifica si existe un solapamiento con reservas confirmadas o en curso.
   * Regla de colisión de intervalos:
   * (F_inicio_nueva <= F_fin_existente) AND (F_fin_nueva >= F_inicio_existente)
   */
  static async checkOverlap(
    herramientaId: string,
    fechaInicio: Date,
    fechaFin: Date,
    excludeLoanId?: string
  ): Promise<boolean> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const query: any = {
      herramientaId,
      $or: [
        { estado: 'en_curso', fechaInicio: { $lte: fechaFin }, $or: [{ fechaFin: { $gte: fechaInicio } }, { fechaFin: { $lt: today } }] },
        { estado: 'aprobado', fechaInicio: { $lte: fechaFin }, fechaFin: { $gte: fechaInicio } }
      ]
    };

    if (excludeLoanId) {
      query._id = { $ne: excludeLoanId };
    }

    const overlap = await Loan.findOne(query);
    return overlap !== null;
  }

  /**
   * Valida que las fechas de la reserva sean coherentes
   */
  static validateDates(
    inicioInput: Date | string,
    finInput: Date | string,
    maxDias: number = 30
  ): { valid: boolean; error?: string; inicio?: Date; fin?: Date } {
    const inicio = this.parseDate(inicioInput);
    const fin = this.parseDate(finInput);

    if (isNaN(inicio.getTime()) || isNaN(fin.getTime())) {
      return { valid: false, error: 'Las fechas proporcionadas no son válidas' };
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Comparamos timestamps a medianoche local:
    if (inicio.getTime() < today.getTime()) {
      const dia = String(today.getDate()).padStart(2, '0');
      const mes = String(today.getMonth() + 1).padStart(2, '0');
      const anio = today.getFullYear();
      return {
        valid: false,
        error: `La fecha de inicio no puede ser anterior al día de hoy (${dia}/${mes}/${anio})`
      };
    }

    if (fin.getTime() < inicio.getTime()) {
      return { valid: false, error: 'La fecha de devolución no puede ser anterior a la fecha de inicio' };
    }

    const diffTime = fin.getTime() - inicio.getTime();
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24)) + 1;

    if (diffDays > maxDias) {
      return { valid: false, error: `El préstamo excede el máximo permitido de ${maxDias} días (seleccionaste ${diffDays} días)` };
    }

    return { valid: true, inicio, fin };
  }

  /**
   * Cancela automáticamente cualquier solicitud pendiente cuyo tiempo de 15 minutos haya expirado,
   * liberando la herramienta para otros usuarios.
   */
  static async cancelarPrestamosExpirados(): Promise<number> {
    const ahora = new Date();
    const expired = {
      estado: 'pendiente',
      estadoPago: 'pendiente_pago',
      fechaLimitePago: { $lt: ahora }
    };
    const candidates = await Loan.find(expired).select('_id').lean();
    let count = 0;
    for (const { _id } of candidates) {
      const loan = await Loan.findOneAndUpdate({ _id, ...expired }, {
        $set: { estado: 'cancelado', estadoPago: 'rechazado',
          notasPropietario: 'Cancelado automáticamente por expiración del plazo de pago.' },
        $inc: { __v: 1 }, $push: { timeline: { state: 'cancelado', at: ahora } }
      }, { new: true });
      if (!loan) continue;
      this.publishChange(loan);
      count++;
    }
    return count;
  }
}
