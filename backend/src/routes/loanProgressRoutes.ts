import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { Error as MongooseError, isObjectIdOrHexString, Types } from 'mongoose';
import { Loan, ILoan } from '../models/Loan';
import { LoanEvidence } from '../models/LoanEvidence';
import { Incident } from '../models/Incident';
import { Review } from '../models/Review';
import { User } from '../models/User';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { notifyDataChanged } from '../config/socket';
import { LoanService, ReservationConflict } from '../services/loanService';
import { ApiResponse } from '../views/apiResponse';

const router = Router({ mergeParams: true });
const requiredState = { deliver: 'aprobado', return: 'en_curso' } as const;
const hash = (loanId: string, action: string, code: string) =>
  createHash('sha256').update(loanId + ':' + action + ':' + code).digest('hex');

router.use(async (req: AuthenticatedRequest, res, next) => {
  try {
    const id = req.params.id;
    const userId = req.user!.id;
    const loan = typeof id === 'string' && isObjectIdOrHexString(id) && await Loan.findOne({
      _id: id, $or: [{ propietarioId: userId }, { solicitanteId: userId }]
    }).select('+handoff');
    if (!loan) return void ApiResponse.error({ res, statusCode: 404, message: 'Préstamo no encontrado' });
    res.locals.loan = loan;
    res.set('Cache-Control', 'no-store');
    next();
  } catch (error) { next(error); }
});

router.get('/', async (_req, res, next) => {
  try {
    const loan: ILoan = res.locals.loan;
    const [evidence, reviews, incidents] = await Promise.all([
      LoanEvidence.find({ loanId: loan._id }).populate('authorId', 'nombre').sort({ createdAt: 1 }).lean(),
      Review.find({ prestamoId: loan._id }).select('emisorId receptorId calificacion comentario createdAt').lean(),
      Incident.find({ loanId: loan._id }).sort({ createdAt: -1 }).lean()
    ]);
    ApiResponse.success({ res, data: { evidence, reviews, incidents } });
  } catch (error) { next(error); }
});

router.post('/code/:action', async (req: AuthenticatedRequest, res, next) => {
  try {
    const loan: ILoan = res.locals.loan;
    const action = req.params.action;
    if ((action !== 'deliver' && action !== 'return') || loan.estado !== requiredState[action] ||
        String(loan.propietarioId) !== req.user!.id) {
      return void ApiResponse.error({ res, statusCode: 403, message: 'El propietario solo puede generar el código de la acción vigente' });
    }
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 30 * 60_000);
    loan.handoff = { action, hash: hash(loan.id, action, code), expiresAt };
    await loan.save();
    ApiResponse.success({ res, data: { code, expiresAt } });
  } catch (error) { sendError(error, res, next); }
});

router.post('/confirm/:action', async (req: AuthenticatedRequest, res, next) => {
  try {
    const loan: ILoan = res.locals.loan;
    const action = req.params.action;
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if ((action !== 'deliver' && action !== 'return') || String(loan.solicitanteId) !== req.user!.id) {
      return void ApiResponse.error({ res, statusCode: 403, message: 'La confirmación corresponde al solicitante' });
    }
    if (loan.estado !== requiredState[action] || !loan.handoff || loan.handoff.action !== action ||
        loan.handoff.expiresAt <= new Date() || !/^[A-Za-z0-9_-]{6,12}$/.test(code) ||
        loan.handoff.hash !== hash(loan.id, action, code)) {
      return void ApiResponse.error({ res, statusCode: 409, message: 'Código inválido, vencido o ya utilizado' });
    }
    const now = new Date();
    if (action === 'deliver') {
      if (await Loan.exists({ herramientaId: loan.herramientaId, estado: 'en_curso', _id: { $ne: loan._id } })) {
        return void ApiResponse.error({ res, statusCode: 409, message: 'La herramienta aún figura en otro préstamo activo' });
      }
    }
    const changes = action === 'deliver'
      ? { estado: 'en_curso', fechaEntregaReal: now }
      : { estado: 'devuelto', fechaDevolucionReal: now };
    const confirm = async () => {
      const updated = await Loan.findOneAndUpdate({
        _id: loan._id, estado: requiredState[action], solicitanteId: req.user!.id,
        'handoff.action': action, 'handoff.hash': hash(loan.id, action, code),
        'handoff.expiresAt': { $gt: new Date() }
      }, {
        $set: changes, $unset: { handoff: 1 }, $inc: { __v: 1 },
        $push: { timeline: { state: changes.estado, at: now, actorId: new Types.ObjectId(req.user!.id) } }
      }, { new: true });
      if (!updated) throw new ReservationConflict('El código venció, cambió o ya fue utilizado');
      return updated;
    };
    const updated = action === 'deliver' ? await LoanService.withReservationLock(String(loan.herramientaId), async () => {
      if (await Loan.exists({ herramientaId: loan.herramientaId, estado: 'en_curso', _id: { $ne: loan._id } })) {
        throw new ReservationConflict('La herramienta sigue en otro préstamo');
      }
      return confirm();
    }) : await confirm();
    LoanService.publishChange(updated);
    ApiResponse.success({ res, data: { confirmedAt: now, state: updated.estado } });
  } catch (error) { sendError(error, res, next); }
});

router.post('/deliver', async (req: AuthenticatedRequest, res, next) => {
  try {
    const loan: ILoan = res.locals.loan;
    if (String(loan.propietarioId) !== req.user!.id) {
      return void ApiResponse.error({ res, statusCode: 403, message: 'Solo el propietario puede entregar la herramienta' });
    }
    if (loan.estado !== 'aprobado') {
      return void ApiResponse.error({ res, statusCode: 409, message: 'El préstamo debe estar aprobado para entregarse' });
    }
    const now = new Date();
    const updated = await LoanService.withReservationLock(String(loan.herramientaId), async () => {
      if (await Loan.exists({ herramientaId: loan.herramientaId, estado: 'en_curso', _id: { $ne: loan._id } })) {
        throw new ReservationConflict('La herramienta aún figura en otro préstamo activo');
      }
      const doc = await Loan.findOneAndUpdate(
        { _id: loan._id, estado: 'aprobado', propietarioId: req.user!.id },
        {
          $set: { estado: 'en_curso', fechaEntregaReal: now },
          $unset: { handoff: 1 },
          $inc: { __v: 1 },
          $push: { timeline: { state: 'en_curso', at: now, actorId: new Types.ObjectId(req.user!.id) } }
        },
        { new: true }
      );
      if (!doc) throw new ReservationConflict('No se pudo registrar la entrega');
      return doc;
    });
    LoanService.publishChange(updated);
    ApiResponse.success({ res, data: { deliveredAt: now, state: updated.estado } });
  } catch (error) { sendError(error, res, next); }
});

router.post('/return-request', async (req: AuthenticatedRequest, res, next) => {
  try {
    const loan: ILoan = res.locals.loan;
    if (String(loan.solicitanteId) !== req.user!.id) {
      return void ApiResponse.error({ res, statusCode: 403, message: 'Solo quien pidió la herramienta puede marcar la devolución' });
    }
    if (loan.estado !== 'en_curso') {
      return void ApiResponse.error({ res, statusCode: 409, message: 'La herramienta debe estar en curso para devolverse' });
    }
    if (loan.devolucionSolicitadaAt) {
      return void ApiResponse.success({ res, data: { requestedAt: loan.devolucionSolicitadaAt } });
    }
    const now = new Date();
    const updated = await Loan.findOneAndUpdate(
      { _id: loan._id, estado: 'en_curso', solicitanteId: req.user!.id },
      { $set: { devolucionSolicitadaAt: now }, $inc: { __v: 1 } },
      { new: true }
    );
    if (!updated) {
      return void ApiResponse.error({ res, statusCode: 409, message: 'No se pudo registrar la solicitud de devolución' });
    }
    LoanService.publishChange(updated);
    ApiResponse.success({ res, data: { requestedAt: now } });
  } catch (error) { sendError(error, res, next); }
});

router.post('/return-receive', async (req: AuthenticatedRequest, res, next) => {
  try {
    const loan: ILoan = res.locals.loan;
    if (String(loan.propietarioId) !== req.user!.id) {
      return void ApiResponse.error({ res, statusCode: 403, message: 'Solo el propietario puede confirmar que recibió la herramienta' });
    }
    if (loan.estado !== 'en_curso') {
      return void ApiResponse.error({ res, statusCode: 409, message: 'El préstamo debe estar en curso para recibir la devolución' });
    }
    if (!loan.devolucionSolicitadaAt) {
      return void ApiResponse.error({ res, statusCode: 409, message: 'El solicitante aún no ha marcado la devolución de la herramienta' });
    }
    const now = new Date();
    const updated = await Loan.findOneAndUpdate(
      { _id: loan._id, estado: 'en_curso', propietarioId: req.user!.id, devolucionSolicitadaAt: { $exists: true } },
      {
        $set: { estado: 'devuelto', fechaDevolucionReal: now },
        $unset: { handoff: 1 },
        $inc: { __v: 1 },
        $push: { timeline: { state: 'devuelto', at: now, actorId: new Types.ObjectId(req.user!.id) } }
      },
      { new: true }
    );
    if (!updated) {
      return void ApiResponse.error({ res, statusCode: 409, message: 'No se pudo confirmar la recepción' });
    }
    LoanService.publishChange(updated);
    ApiResponse.success({ res, data: { returnedAt: now, state: updated.estado } });
  } catch (error) { sendError(error, res, next); }
});

router.post('/evidence', async (req: AuthenticatedRequest, res, next) => {
  try {
    const loan: ILoan = res.locals.loan;
    const action: unknown = req.body?.action;
    const data = req.body?.photo;
    if ((action !== 'deliver' && action !== 'return') || loan.estado !== requiredState[action]) {
      return void ApiResponse.error({ res, statusCode: 409, message: 'La fase de la evidencia ya no está vigente' });
    }
    const limit = 5 * 1024 * 1024;
    const match = typeof data === 'string' && data.length < 7_000_000
      && /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
    const photo = match ? Buffer.from(match[2], 'base64') : null;
    if (!match || !photo || !photo.length || photo.length > limit) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Adjunta una imagen JPG, PNG o WebP de hasta 5 MB' });
    }
    const evidence = await LoanEvidence.create({ loanId: loan._id, authorId: req.user!.id, action, mime: match[1], photo });
    notifyDataChanged('loan-progress', { users: [String(loan.propietarioId), String(loan.solicitanteId)] });
    ApiResponse.created({ res, data: { id: evidence.id } });
  } catch (error) { next(error); }
});

router.get('/evidence/:evidenceId', async (req, res, next) => {
  try {
    const { evidenceId } = req.params;
    const evidence = typeof evidenceId === 'string' && isObjectIdOrHexString(evidenceId) &&
      await LoanEvidence.findOne({ _id: evidenceId, loanId: res.locals.loan._id }).select('+photo');
    if (!evidence) return void ApiResponse.error({ res, statusCode: 404, message: 'Evidencia no encontrada' });
    res.set('X-Content-Type-Options', 'nosniff').type(evidence.mime).send(evidence.photo);
  } catch (error) { next(error); }
});

router.post('/review', async (req: AuthenticatedRequest, res, next) => {
  try {
    const loan: ILoan = res.locals.loan;
    const rating = req.body?.rating;
    const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim() : '';
    if (loan.estado !== 'devuelto' || !Number.isInteger(rating) || rating < 1 || rating > 5 || comment.length > 1000) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'La reseña requiere un préstamo finalizado y entre una y cinco estrellas' });
    }
    const author = new Types.ObjectId(req.user!.id);
    const recipient = author.equals(loan.propietarioId) ? loan.solicitanteId : loan.propietarioId;
    const filter = { prestamoId: loan._id, emisorId: author };
    if (await Review.exists(filter)) {
      return void ApiResponse.error({ res, statusCode: 409, message: 'Ya calificaste este préstamo' });
    }
    await Review.create({ ...filter, receptorId: recipient, calificacion: rating, comentario: comment, workflow: true });
    const [stats] = await Review.aggregate([
      { $match: { receptorId: recipient } },
      { $group: { _id: null, average: { $avg: '$calificacion' }, count: { $sum: 1 } } }
    ]);
    await User.updateOne({
      _id: recipient, $or: [{ reputacionCantidad: { $exists: false } }, { reputacionCantidad: { $lte: stats.count } }]
    }, { $set: { reputacionPromedio: stats.average, reputacionCantidad: stats.count } });
    notifyDataChanged('loan-progress', { users: [String(author), String(recipient)] });
    notifyDataChanged('tools');
    ApiResponse.created({ res, message: 'Calificación guardada' });
  } catch (error) { sendError(error, res, next); }
});

router.post('/incident', async (req: AuthenticatedRequest, res, next) => {
  try {
    const loan: ILoan = res.locals.loan;
    const kind = req.body?.kind;
    const detail = typeof req.body?.detail === 'string' ? req.body.detail.trim() : '';
    if (!['en_curso', 'devuelto'].includes(loan.estado) || !['damage', 'loss'].includes(kind) || !detail || detail.length > 1000) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Indica el tipo y los detalles de la incidencia' });
    }
    await Incident.create({ loanId: loan._id, authorId: req.user!.id, kind, detail });
    notifyDataChanged('loan-progress', { admins: true, users: [String(loan.propietarioId), String(loan.solicitanteId)] });
    ApiResponse.created({ res, message: 'Incidencia registrada' });
  } catch (error) { next(error); }
});

function sendError(error: unknown, res: import('express').Response, next: import('express').NextFunction) {
  if (error instanceof ReservationConflict) return ApiResponse.error({ res, statusCode: 409, message: error.message });
  if (error instanceof MongooseError.VersionError || (error as { code?: number }).code === 11000) {
    return ApiResponse.error({ res, statusCode: 409, message: 'Ya existe una confirmación o el préstamo cambió' });
  }
  next(error);
}

export default router;
