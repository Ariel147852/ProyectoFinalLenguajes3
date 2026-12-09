import { recordNotification } from '../services/notificationService';
import { Router } from 'express';
import { Types, isObjectIdOrHexString } from 'mongoose';
import { User } from '../models/User';
import { ILoan, Loan } from '../models/Loan';
import { LoanMessage } from '../models/LoanMessage';
import { AuthenticatedRequest, authenticateJWT } from '../middlewares/authMiddleware';
import { ApiResponse } from '../views/apiResponse';
import { notifyDataChanged, onlineAccount, emitToAccount } from '../config/socket';

export const participantFilter = (id: string) => ({
  $or: [{ propietarioId: id }, { solicitanteId: id }]
});

const router = Router();
router.use(authenticateJWT, (req: AuthenticatedRequest, res, next) => {
  if (req.user?.rol !== 'user') {
    return void ApiResponse.error({ res, statusCode: 403, message: 'Chat de préstamos disponible para vecinos' });
  }
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const id = req.user!.id;
    const [loans, unread] = await Promise.all([
      Loan.find(participantFilter(id))
        .select('herramientaId solicitanteId propietarioId estado estadoPago fechaInicio fechaFin createdAt +archivedChatBy')
        .populate<{ herramientaId: { nombre: string } | null }>('herramientaId', 'nombre')
        .sort({ createdAt: -1 }).lean(),
      LoanMessage.aggregate<{ _id: Types.ObjectId; count: number }>([
        { $match: { recipientId: new Types.ObjectId(id), read: false } },
        { $group: { _id: '$loanId', count: { $sum: 1 } } }
      ])
    ]);
    const users = await User.find({
      _id: { $in: loans.map(loan => String(loan.propietarioId) === id ? loan.solicitanteId : loan.propietarioId) }
    }).select('nombre').lean();
    const peers = new Map(users.map(user => [String(user._id), user.nombre]));
    const counts = new Map(unread.map(item => [String(item._id), item.count]));
    ApiResponse.success({ res, data: loans.map(loan => {
      const owner = String(loan.propietarioId) === id;
      const peerId = String(owner ? loan.solicitanteId : loan.propietarioId);
      return {
        id: String(loan._id), peerId, owner, status: loan.estado, paymentStatus: loan.estadoPago, start: loan.fechaInicio, end: loan.fechaFin,
        peerName: peers.get(peerId) ?? 'Usuario', online: onlineAccount(peerId),
        toolName: loan.herramientaId?.nombre ?? 'Herramienta',
        archived: loan.archivedChatBy?.some(account => String(account) === id) ?? false,
        unread: counts.get(String(loan._id)) ?? 0
      };
    }) });
  } catch (error) { next(error); }
});

router.use('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const { id } = req.params;
    const loan = typeof id === 'string' && isObjectIdOrHexString(id) && await Loan.findOne({
      _id: id, ...participantFilter(req.user!.id)
    }).select('propietarioId solicitanteId estado').lean<Pick<ILoan, 'propietarioId' | 'solicitanteId' | 'estado'> | null>();
    if (!loan) return void ApiResponse.error({ res, statusCode: 404, message: 'Conversación no encontrada' });
    res.locals.loanState = loan.estado;
    res.locals.peer = String(String(loan.propietarioId) === req.user!.id ? loan.solicitanteId : loan.propietarioId);
    next();
  } catch (error) { next(error); }
});

router.get('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const before = req.query.before;
    if (before !== undefined && (typeof before !== 'string' || !isObjectIdOrHexString(before))) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Cursor inválido' });
    }
    const messages = await LoanMessage.find({
      loanId: req.params.id, ...(before ? { _id: { $lt: before } } : {})
    }).sort({ _id: -1 }).limit(50).lean();
    ApiResponse.success({ res, data: messages.reverse() });
  } catch (error) { next(error); }
});

router.get('/:id/search', async (req, res, next) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    if (query.length < 2) return void ApiResponse.success({ res, data: [] });
    const escaped = query.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
    const data = await LoanMessage.find({ loanId: req.params.id, text: new RegExp(escaped, 'i') })
      .sort({ _id: -1 }).limit(30).lean();
    ApiResponse.success({ res, data });
  } catch (error) { next(error); }
});

router.put('/:id/archive', async (req: AuthenticatedRequest, res, next) => {
  try {
    if (typeof req.body?.active !== 'boolean' || !['devuelto', 'rechazado', 'cancelado'].includes(res.locals.loanState)) {
      return void ApiResponse.error({ res, statusCode: 409, message: 'Solo se pueden archivar conversaciones finalizadas' });
    }
    const id = new Types.ObjectId(req.user!.id);
    const update = req.body.active ? { $addToSet: { archivedChatBy: id } } : { $pull: { archivedChatBy: id } };
    await Loan.updateOne({ _id: req.params.id }, update);
    notifyDataChanged('loan-chat-list', { users: [req.user!.id] });
    ApiResponse.success({ res });
  } catch (error) { next(error); }
});

router.post('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const type = req.body?.tipoContenido ?? 'texto';
    const mediaUrl = typeof req.body?.mediaUrl === 'string' ? req.body.mediaUrl : '';
    if (!['texto', 'imagen', 'video', 'audio', 'archivo'].includes(type) || (type === 'texto' && mediaUrl) ||
        (type !== 'texto' && !decodeAttachment(type, mediaUrl))) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Adjunta una imagen o un video válido de hasta 8 MB' });
    }
    const point = req.body?.location;
    const location = point == null ? undefined :
      typeof point.lat === 'number' && Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
      typeof point.lng === 'number' && Number.isFinite(point.lng) && Math.abs(point.lng) <= 180
        ? { lat: point.lat, lng: point.lng } : null;
    if (location === null || (!text && !mediaUrl && !location) || text.length > 2000) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Escribe un mensaje de hasta 2000 caracteres' });
    }
    const senderId = req.user!.id;
    const recipientId: string = res.locals.peer;
    const loanId = req.params.id;
    const clientId = typeof req.body?.clientId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.clientId)
      ? req.body.clientId : undefined;
    const previous = () => LoanMessage.findOne({ loanId, senderId, clientId }).select('_id').lean();
    if (clientId) {
      const existing = await previous();
      if (existing) return void ApiResponse.success({ res, data: { _id: existing._id } });
    }
    let reply;
    const replyTo = req.body?.replyTo;
    if (replyTo != null) {
      const original = typeof replyTo === 'string' && isObjectIdOrHexString(replyTo) &&
        await LoanMessage.findOne({ loanId, _id: replyTo }).select('text').lean();
      if (!original) return void ApiResponse.error({ res, statusCode: 400, message: 'La respuesta debe pertenecer a esta conversación' });
      reply = { messageId: original._id, excerpt: original.text?.slice(0, 160) || 'Mensaje adjunto' };
    }
    const filename = typeof req.body?.filename === 'string'
      ? req.body.filename.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '').trim().slice(0, 100) : undefined;
    let message;
    try {
      message = await LoanMessage.create({ loanId, senderId, recipientId, text, tipoContenido: type, mediaUrl, clientId, reply, filename, location });
    } catch (error) {
      if (!clientId || (error as { code?: number }).code !== 11000) throw error;
      const existing = await previous();
      if (!existing) throw error;
      return void ApiResponse.success({ res, data: { _id: existing._id } });
    }
    void recordNotification(recipientId, String(req.params.id), 'message:' + message.id, 'message', 'Nuevo mensaje de préstamo')
      .catch(error => console.error('Error al guardar notificación de mensaje', error));
    emitToAccount(recipientId, 'loan_chat_message', { loanId: req.params.id });
    notifyDataChanged('loan-chat', { users: [senderId, recipientId] });
    notifyDataChanged('admin-operations', { admins: true });
    ApiResponse.created({ res, data: { _id: message.id }, message: 'Mensaje enviado' });
  } catch (error) { next(error); }
});

function decodeAttachment(type: string, data: string) {
  const maxSize = 8 * 1024 * 1024;
  if (data.length > 4 * Math.ceil(maxSize / 3) + 128) return null;
  const separator = data.indexOf(',');
  if (separator < 0 || separator > 96) return null;
  const mime = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64$/i.exec(data.slice(0, separator))?.[1].toLowerCase();
  const prefix = type === 'imagen' ? 'image/' : type === 'video' ? 'video/' : type === 'audio' ? 'audio/' : '';
  if (!mime || mime === 'image/svg+xml' || (prefix && !mime.startsWith(prefix))) return null;
  const base64 = data.slice(separator + 1);
  if (!base64 || base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const bytes = Buffer.from(base64, 'base64');
  return bytes.length <= maxSize ? { mime, bytes } : null;
}

router.get('/:id/media/:messageId', async (req: AuthenticatedRequest, res, next) => {
  try {
    const { messageId } = req.params;
    const message = typeof messageId === 'string' && isObjectIdOrHexString(messageId) &&
      await LoanMessage.findOne({ _id: messageId, loanId: req.params.id }).select('tipoContenido +mediaUrl').lean();
    const media = message && message.tipoContenido && message.mediaUrl
      ? decodeAttachment(message.tipoContenido, message.mediaUrl)
      : null;
    if (!media) return void ApiResponse.error({ res, statusCode: 404, message: 'Archivo no encontrado' });
    if (message && message.tipoContenido === 'archivo') res.attachment('adjunto');
    res.set('X-Content-Type-Options', 'nosniff').type(media.mime).send(media.bytes);
  } catch (error) { next(error); }
});

router.patch('/:id/read', async (req: AuthenticatedRequest, res, next) => {
  try {
    const through = req.body?.through;
    if (typeof through !== 'string' || !isObjectIdOrHexString(through) ||
        !await LoanMessage.exists({ _id: through, loanId: req.params.id })) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Mensaje inválido' });
    }
    const id = req.user!.id;
    const result = await LoanMessage.updateMany({
      loanId: req.params.id, recipientId: id, read: false, _id: { $lte: through }
    }, { $set: { read: true } });
    if (result.modifiedCount) {
      notifyDataChanged('loan-chat-list', { users: [id] });
      notifyDataChanged('loan-chat', { users: [res.locals.peer] });
    }
    ApiResponse.success({ res });
  } catch (error) { next(error); }
});

export default router;
