
import { Types, isObjectIdOrHexString, Error as MongooseError } from 'mongoose';
import { Response, NextFunction } from 'express';
import { Loan } from '../models/Loan';
import { Tool } from '../models/Tool';
import { LoanService, ReservationConflict } from '../services/loanService';
import { ApiResponse } from '../views/apiResponse';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';

function handleLoanError(error: unknown, res: Response, next: NextFunction): void {
  if (error instanceof ReservationConflict) {
    ApiResponse.error({ res, statusCode: 409, message: error.message });
    return;
  }
  if (error instanceof MongooseError.VersionError) {
    ApiResponse.error({ res, statusCode: 409, message: 'El préstamo cambió. Revisa su estado actualizado.' });
    return;
  }
  next(error);
}

export const requestLoan = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { herramientaId, fechaInicio, fechaFin, notasSolicitante } = req.body;
    const solicitanteId = req.user?.id;

    if (typeof herramientaId !== 'string' || !isObjectIdOrHexString(herramientaId) || !fechaInicio || !fechaFin) {
      ApiResponse.error({
        res,
        statusCode: 400,
        message: 'La herramienta y las fechas de inicio y fin son obligatorias'
      });
      return;
    }

    const tool = await Tool.findById(herramientaId);
    if (!tool || !tool.activa) {
      ApiResponse.error({
        res,
        statusCode: 404,
        message: 'La herramienta seleccionada no está disponible o no existe'
      });
      return;
    }

    // Regla de Negocio: No se puede prestar una herramienta a uno mismo
    if (tool.propietarioId.toString() === solicitanteId) {
      ApiResponse.error({
        res,
        statusCode: 400,
        message: 'No puedes solicitar el préstamo de tu propia herramienta'
      });
      return;
    }

    // Validación de coherencia de fechas sin desfaces de zona horaria
    const validation = LoanService.validateDates(fechaInicio, fechaFin, tool.maxDiasPrestamo);
    if (!validation.valid || !validation.inicio || !validation.fin) {
      ApiResponse.error({
        res,
        statusCode: 400,
        message: validation.error || 'Fechas inválidas'
      });
      return;
    }

    const inicio = validation.inicio;
    const fin = validation.fin;

    // Regla de Negocio Crítica: Anti-solapamiento de fechas
    const loan = await LoanService.withReservationLock(String(tool._id), async () => {
      const duplicate = await Loan.exists({
        herramientaId: tool._id, solicitanteId, estado: 'pendiente',
        fechaInicio: { $lte: fin }, fechaFin: { $gte: inicio }
      });
      if (duplicate || await LoanService.checkOverlap(String(tool._id), inicio, fin)) {
        throw new ReservationConflict('Ya existe una solicitud o reserva para estas fechas');
      }
      return Loan.create({
        herramientaId: tool._id, solicitanteId, propietarioId: tool.propietarioId,
        fechaInicio: inicio, fechaFin: fin, notasSolicitante: notasSolicitante || '',
        estado: 'pendiente', estadoPago: 'pendiente_pago',
        fechaLimitePago: new Date(Date.now() + 15 * 60_000),
        timeline: [{ state: 'pendiente', at: new Date(), actorId: solicitanteId }]
      });
    });

    LoanService.publishChange(loan);

    const populatedLoan = await Loan.findById(loan._id)
      .populate('herramientaId', 'nombre categoria imagenes')
      .populate('propietarioId', 'nombre email telefono datosFinancieros');

    ApiResponse.created({
      res,
      message: 'Solicitud de préstamo enviada exitosamente al propietario',
      data: populatedLoan
    });
  } catch (error) {
    handleLoanError(error, res, next);
  }
};

export const respondToLoan = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const { accion, notasPropietario } = req.body; // 'aprobar' | 'rechazar'

    if (!['aprobar', 'rechazar'].includes(accion)) {
      ApiResponse.error({
        res,
        statusCode: 400,
        message: "La acción debe ser 'aprobar' o 'rechazar'"
      });
      return;
    }

    const loan = await Loan.findById(id);
    if (!loan) {
      ApiResponse.error({ res, statusCode: 404, message: 'Solicitud de préstamo no encontrada' });
      return;
    }

    // Solo el propietario puede responder
    if (loan.propietarioId.toString() !== req.user?.id) {
      ApiResponse.error({ res, statusCode: 403, message: 'Solo el propietario puede gestionar esta solicitud' });
      return;
    }

    if (loan.estado !== 'pendiente') {
      ApiResponse.error({
        res,
        statusCode: 400,
        message: `No se puede modificar una solicitud en estado: ${loan.estado}`
      });
      return;
    }

    if (accion === 'aprobar') {
      loan.estado = 'aprobado';
    } else {
      loan.estado = 'rechazado';
      loan.estadoPago = 'rechazado';
    }

    if (notasPropietario) {
      loan.notasPropietario = notasPropietario;
    }

    loan.timeline.push({ state: loan.estado, at: new Date(), actorId: new Types.ObjectId(req.user!.id) });
    if (loan.estado === 'aprobado') await LoanService.saveApproval(loan);
    else await loan.save();
    LoanService.publishChange(loan);

    ApiResponse.success({
      res,
      message: `Préstamo ${loan.estado === 'aprobado' ? 'aprobado' : 'rechazado'} con éxito`,
      data: loan
    });
  } catch (error) {
    handleLoanError(error, res, next);
  }
};

export const cancelLoan = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const account = req.user!.id;
    const loan = await Loan.findOne({ _id: req.params.id, $or: [{ solicitanteId: account }, { propietarioId: account }] });
    if (!loan) return void ApiResponse.error({ res, statusCode: 404, message: 'Solicitud no encontrada' });
    const pending = loan.estado === 'pendiente' && loan.estadoPago === 'pendiente_pago' &&
      String(loan.solicitanteId) === account;
    if (!pending && loan.estado !== 'aprobado') {
      return void ApiResponse.error({ res, statusCode: 409, message: 'Solo se puede cancelar una solicitud sin comprobante o una reserva sin entregar' });
    }
    loan.estado = 'cancelado';
    if (loan.estadoPago !== 'validado') loan.estadoPago = 'rechazado';
    loan.timeline.push({ state: loan.estado, at: new Date(), actorId: new Types.ObjectId(req.user!.id) });
    await loan.save();
    LoanService.publishChange(loan);
    ApiResponse.success({ res });
  } catch (error) { handleLoanError(error, res, next); }
};

export const getMyBorrowerLoans = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    // Cancelar automáticamente solicitudes expiradas de más de 15 minutos
    await LoanService.cancelarPrestamosExpirados();

    const loans = await Loan.find({ solicitanteId: req.user?.id })
      .populate('herramientaId', 'nombre categoria imagenes direccionZona')
      .populate('propietarioId', 'nombre email telefono datosFinancieros')
      .sort({ createdAt: -1 });

    ApiResponse.success({ res, data: loans });
  } catch (error) {
    handleLoanError(error, res, next);
  }
};

export const getMyLenderLoans = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    // Cancelar automáticamente solicitudes expiradas de más de 15 minutos
    await LoanService.cancelarPrestamosExpirados();

    const loans = await Loan.find({ propietarioId: req.user?.id })
      .populate('herramientaId', 'nombre categoria imagenes')
      .populate('solicitanteId', 'nombre email telefono reputacionPromedio')
      .sort({ createdAt: -1 });

    ApiResponse.success({ res, data: loans });
  } catch (error) {
    handleLoanError(error, res, next);
  }
};

export const subirComprobantePago = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const { comprobantePagoUrl, metodoPago, numeroReferenciaPago } = req.body;
    const userId = req.user?.id;

    if (!comprobantePagoUrl) {
      ApiResponse.error({ res, statusCode: 400, message: 'La imagen del comprobante de pago es obligatoria' });
      return;
    }

    const loan = await Loan.findById(id);
    if (!loan) {
      ApiResponse.error({ res, statusCode: 404, message: 'Préstamo no encontrado' });
      return;
    }

    if (loan.solicitanteId.toString() !== userId) {
      ApiResponse.error({ res, statusCode: 403, message: 'Solo el solicitante del préstamo puede subir el comprobante de pago' });
      return;
    }

    if (loan.estado !== 'pendiente') {
      ApiResponse.error({ res, statusCode: 400, message: `El préstamo no está pendiente de pago (estado actual: ${loan.estado})` });
      return;
    }

    // Comprobar si el reloj de 15 minutos expiró
    const ahora = new Date();
    if (loan.fechaLimitePago && loan.fechaLimitePago < ahora) {
      loan.estado = 'cancelado';
      loan.estadoPago = 'rechazado';
      loan.timeline.push({ state: 'cancelado', at: ahora });
      await loan.save();
      LoanService.publishChange(loan);

      ApiResponse.error({
        res,
        statusCode: 400,
        message: 'El tiempo límite de 15 minutos para realizar el pago ha expirado. El producto ha sido liberado.'
      });
      return;
    }

    loan.comprobantePagoUrl = comprobantePagoUrl.trim();
    loan.metodoPago = metodoPago === 'transferencia' ? 'transferencia' : 'deuna';
    loan.numeroReferenciaPago = numeroReferenciaPago ? numeroReferenciaPago.trim() : '';
    loan.fechaPagoSubido = ahora;
    loan.estadoPago = 'pendiente_validacion';
    await loan.save();
    LoanService.publishChange(loan);

    ApiResponse.success({
      res,
      message: 'Comprobante de pago subido exitosamente. En espera de que el propietario valide el pago.',
      data: loan
    });
  } catch (error) {
    handleLoanError(error, res, next);
  }
};

export const validarPagoPrestamo = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const { accion, motivoRechazo } = req.body; // 'validar' | 'rechazar'
    const userId = req.user?.id;

    if (!['validar', 'rechazar'].includes(accion)) {
      ApiResponse.error({ res, statusCode: 400, message: 'La acción debe ser "validar" o "rechazar"' });
      return;
    }

    const loan = await Loan.findById(id);
    if (!loan) {
      ApiResponse.error({ res, statusCode: 404, message: 'Préstamo no encontrado' });
      return;
    }

    if (loan.propietarioId.toString() !== userId) {
      ApiResponse.error({ res, statusCode: 403, message: 'Solo el propietario de la herramienta puede validar el pago' });
      return;
    }

    if (loan.estado !== 'pendiente' || loan.estadoPago !== 'pendiente_validacion') {
      ApiResponse.error({ res, statusCode: 409, message: 'El préstamo no tiene un pago pendiente de validación.' });
      return;
    }

    if (accion === 'validar') {
      loan.estadoPago = 'validado';
      loan.estado = 'aprobado';
      loan.fechaPagoValidado = new Date();
    } else {
      loan.estadoPago = 'rechazado';
      loan.estado = 'rechazado';
      if (motivoRechazo) {
        loan.notasPropietario = motivoRechazo.trim();
      }
    }

    loan.timeline.push({ state: loan.estado, at: new Date(), actorId: new Types.ObjectId(req.user!.id) });
    if (loan.estado === 'aprobado') await LoanService.saveApproval(loan);
    else await loan.save();
    LoanService.publishChange(loan);

    ApiResponse.success({
      res,
      message: accion === 'validar' ? 'Pago validado exitosamente. Préstamo confirmado.' : 'Pago rechazado. Herramienta liberada.',
      data: loan
    });
  } catch (error) {
    handleLoanError(error, res, next);
  }
};

