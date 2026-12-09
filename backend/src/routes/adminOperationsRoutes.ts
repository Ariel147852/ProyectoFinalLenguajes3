import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import { stat } from 'fs/promises';
import { isAbsolute, join } from 'path';
import { promisify } from 'util';
import { Router, Response, NextFunction } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { AdminAudit } from '../models/AdminAudit';
import { Category, listCategories } from '../models/Category';
import { Incident } from '../models/Incident';
import { Loan } from '../models/Loan';
import { User } from '../models/User';
import { ChatMessage } from '../models/ChatMessage';
import { LoanMessage } from '../models/LoanMessage';
import { Tool } from '../models/Tool';
import { notifyDataChanged } from '../config/socket';
import { ApiResponse } from '../views/apiResponse';

export async function auditAdmin(actorId: string, action: string, subject: string, detail?: string) {
  await AdminAudit.create({ actorId, action, subject, detail });
  notifyDataChanged('admin-operations', { admins: true });
}

const router = Router();

const searchLetters: Record<string, string> = {
  a: '[aá]', e: '[eé]', i: '[ií]', o: '[oó]', u: '[uúü]', n: '[nñ]'
};

router.get('/analytics', async (req, res, next) => {
  try {
    const date = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(value + 'T00:00:00.000Z') : null;
    const localToday = new Date();
    localToday.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const from = date(req.query.from) ?? new Date(today.getTime() - 29 * 86_400_000);
    const to = date(req.query.to) ?? today;
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to < from || to.getTime() - from.getTime() > 366 * 86_400_000) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Selecciona un rango de hasta un año' });
    }
    const unit = req.query.unit === 'week' ? 'week' : req.query.unit === 'month' ? 'month' : 'day';
    const match = { createdAt: { $gte: from, $lt: new Date(to.getTime() + 86_400_000) } };
    const bucket = { $dateTrunc: { date: '$createdAt', unit, startOfWeek: 'monday' } };
    const cadence = [{ $match: match }, { $group: { _id: bucket, count: { $sum: 1 } } }, { $sort: { _id: 1 as const } }];
    const [loanStats, userGrowth, users, totalTools, reserved, occupied, overdue, toolActivity, loanChatActivity, communityActivity] = await Promise.all([
      Loan.aggregate([
        { $match: match },
        { $facet: {
          cadence: [{ $group: { _id: bucket, count: { $sum: 1 } } }, { $sort: { _id: 1 } }],
          states: [{ $group: { _id: '$estado', count: { $sum: 1 } } }],
          topTools: [
            { $group: { _id: '$herramientaId', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 10 },
            { $lookup: { from: 'tools', localField: '_id', foreignField: '_id', as: 'tool' } },
            { $project: { count: 1, label: { $ifNull: [{ $first: '$tool.nombre' }, 'Herramienta retirada'] } } }
          ],
          categories: [
            { $lookup: { from: 'tools', localField: 'herramientaId', foreignField: '_id', as: 'tool' } },
            { $group: { _id: { $ifNull: [{ $first: '$tool.categoria' }, 'otros'] }, count: { $sum: 1 } } },
            { $sort: { count: -1 } }, { $limit: 20 }
          ]
        } }
      ]),
      User.aggregate([{ $match: match }, { $group: { _id: bucket, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
      User.aggregate([{ $group: {
        _id: null, total: { $sum: 1 },
        active: { $sum: { $cond: [{ $eq: ['$activo', true] }, 1, 0] } },
        pending: { $sum: { $cond: [{ $eq: ['$cedulaVerificada', false] }, 1, 0] } },
        suspended: { $sum: { $cond: [{ $eq: ['$activo', false] }, 1, 0] } }
      } }]),
      Tool.countDocuments({ activa: true }),
      Loan.distinct('herramientaId', { estado: 'aprobado', fechaInicio: { $lte: localToday }, fechaFin: { $gte: localToday } }),
      Loan.distinct('herramientaId', { estado: 'en_curso' }),
      Loan.countDocuments({ estado: 'en_curso', fechaFin: { $lt: localToday } }),
      Tool.aggregate(cadence), LoanMessage.aggregate(cadence), ChatMessage.aggregate(cadence)
    ]);
    const unavailable = await Tool.countDocuments({ activa: true, _id: { $in: [...reserved, ...occupied] } });
    const reservedTools = await Tool.countDocuments({ activa: true, _id: { $in: reserved } });
    const [series] = loanStats;
    const states = new Map<string, number>(series.states.map((item: { _id: string; count: number }) => [item._id, item.count]));
    const count = (state: string) => states.get(state) ?? 0;
    ApiResponse.success({ res, data: {
      metrics: {
        'Usuarios registrados': users[0]?.total ?? 0, 'Usuarios activos': users[0]?.active ?? 0,
        'Usuarios pendientes de aprobación': users[0]?.pending ?? 0, 'Usuarios suspendidos': users[0]?.suspended ?? 0,
        'Herramientas publicadas': totalTools, 'Herramientas disponibles hoy': totalTools - unavailable,
        'Herramientas reservadas hoy': reservedTools, 'Préstamos activos': count('aprobado') + count('en_curso'),
        'Solicitudes pendientes': count('pendiente'), 'Préstamos aceptados': count('aprobado'),
        'Préstamos rechazados': count('rechazado'), 'Préstamos finalizados': count('devuelto'), 'Devoluciones atrasadas': overdue
      },
      series: { ...series, userGrowth, toolActivity, loanChatActivity, communityActivity }
    } });
  } catch (error) { next(error); }
});

router.get('/identity/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = await User.findById(req.params.id).select('nombre cedula cedulaVerificada +cedulaFrontalUrl +cedulaPosteriorUrl').lean();
    if (!user) return void ApiResponse.error({ res, statusCode: 404, message: 'Usuario no encontrado' });
    await auditAdmin(req.user!.id, 'identity-viewed', String(user._id));
    res.set('Cache-Control', 'no-store');
    ApiResponse.success({ res, data: user });
  } catch (error) { next(error); }
});

router.patch('/identity/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const verified = req.body?.verified;
    const id = req.params.id;
    if (typeof verified !== 'boolean' || typeof id !== 'string' || !isObjectIdOrHexString(id) || id === req.user!.id) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Solicitud de verificación inválida' });
    }
    const user = await User.findOne({ _id: id, rol: 'user' }).select('cedula +cedulaFrontalUrl +cedulaPosteriorUrl');
    if (!user || (verified && (!user.cedula || !user.cedulaFrontalUrl || !user.cedulaPosteriorUrl))) {
      return void ApiResponse.error({ res, statusCode: 409, message: 'La cuenta debe tener cédula y las fotografías originales' });
    }
    await User.updateOne({ _id: id }, { $set: { cedulaVerificada: verified } });
    await auditAdmin(req.user!.id, verified ? 'identity-approved' : 'identity-pending', id);
    notifyDataChanged('users', { admins: true, users: [id] });
    ApiResponse.success({ res });
  } catch (error) { next(error); }
});

router.get('/operations', async (req, res, next) => {
  try {
    const page = Math.max(1, Math.min(10_000, Math.trunc(Number(req.query.page) || 1)));
    const term = typeof req.query.tool === 'string' ? req.query.tool.trim().slice(0, 80) : '';
    const words = term.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/\s+/).filter(Boolean);
    const nameFilters = words.map(word => ({
      nombre: new RegExp(word.replace(/[aeioun.*+?^$()|[\]{}\\]/g, character => searchLetters[character] ?? '\\' + character), 'i')
    }));
    const category = req.query.category;
    const status = req.query.status;
    const toolFilter = {
      ...(nameFilters.length ? { $and: nameFilters } : {}),
      ...(typeof category === 'string' && /^[a-z0-9-]{2,40}$/.test(category) ? { categoria: category } : {}),
      ...(status === 'active' || status === 'hidden' ? { activa: status === 'active' } : {})
    };
    const [tools, toolCount, categories, incidents, audit] = await Promise.all([
      Tool.find(toolFilter).select('nombre categoria activa createdAt propietarioId').populate('propietarioId', 'nombre').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 30).limit(30).lean(),
      Tool.countDocuments(toolFilter),
      listCategories(),
      Incident.find().select('loanId toolId authorId kind detail resolvedAt createdAt').populate('authorId', 'nombre').populate('toolId', 'nombre').sort({ createdAt: -1 }).limit(100).lean(),
      AdminAudit.find().populate('actorId', 'nombre').sort({ createdAt: -1 }).limit(100).lean()
    ]);
    ApiResponse.success({ res, data: { tools, toolCount, categories, incidents, audit } });
  } catch (error) { next(error); }
});

router.patch('/moderate/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const id = req.params.id;
    const active = req.body?.active;
    if (typeof id !== 'string' || !isObjectIdOrHexString(id) || typeof active !== 'boolean') {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Acción inválida' });
    }
    const update = active ? { $set: { activa: true }, $unset: { moderatedAt: 1 } } :
      { $set: { activa: false, moderatedAt: new Date() } };
    const tool = await Tool.findByIdAndUpdate(id, update, { new: true });
    if (!tool) return void ApiResponse.error({ res, statusCode: 404, message: 'Herramienta no encontrada' });
    await auditAdmin(req.user!.id, active ? 'tool-restored' : 'tool-moderated', id, tool.nombre);
    notifyDataChanged('tools');
    notifyDataChanged('subscription', { users: [String(tool.propietarioId)] });
    ApiResponse.success({ res });
  } catch (error) { next(error); }
});

router.put('/categories/:slug', async (req: AuthenticatedRequest, res, next) => {
  try {
    const slug = req.params.slug;
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    const active = req.body?.active;
    if (typeof slug !== 'string' || !/^[a-z0-9-]{2,40}$/.test(slug) || !label || label.length > 60 || typeof active !== 'boolean') {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Categoría inválida' });
    }
    await Category.updateOne({ slug }, { $set: { label, active } }, { upsert: true });
    await auditAdmin(req.user!.id, 'category-updated', slug, label);
    notifyDataChanged('categories');
    ApiResponse.success({ res });
  } catch (error) { next(error); }
});

router.patch('/incidents/:id/resolve', async (req: AuthenticatedRequest, res, next) => {
  try {
    const id = req.params.id;
    const incident = typeof id === 'string' && isObjectIdOrHexString(id) && await Incident.findOneAndUpdate({
      _id: id, resolvedAt: null
    }, { $set: { resolvedAt: new Date(), resolvedBy: req.user!.id } });
    if (!incident) return void ApiResponse.error({ res, statusCode: 409, message: 'La incidencia no está abierta' });
    await auditAdmin(req.user!.id, 'incident-resolved', String(id));
    const loan = incident.loanId ? await Loan.findById(incident.loanId) : null;
    if (loan) notifyDataChanged('loan-progress', { admins: true, users: [String(loan.propietarioId), String(loan.solicitanteId)] });
    ApiResponse.success({ res });
  } catch (error) { next(error); }
});

let backupInProgress = false;
router.post('/backup', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const config = process.env.TOOLLIBRARY_MONGODUMP_CONFIG;
  const directory = process.env.TOOLLIBRARY_BACKUP_DIR;
  if (!config || !directory || !isAbsolute(config) || !isAbsolute(directory)) {
    return void ApiResponse.error({ res, statusCode: 503, message: 'La copia requiere configurar mongodump y su directorio privado en el servidor' });
  }
  if (backupInProgress) return void ApiResponse.error({ res, statusCode: 409, message: 'Ya se está ejecutando una copia' });
  backupInProgress = true;
  try {
    if (!(await stat(config)).isFile() || !(await stat(directory)).isDirectory()) {
      return void ApiResponse.error({ res, statusCode: 503, message: 'La configuración de respaldo del servidor no está disponible' });
    }
    const file = 'toollibrary-' + new Date().toISOString().slice(0, 10) + '-' + randomUUID() + '.archive.gz';
    await promisify(execFile)('mongodump', ['--config=' + config, '--archive=' + join(directory, file), '--gzip'], {
      timeout: 15 * 60_000, windowsHide: true
    });
    await auditAdmin(req.user!.id, 'database-backup', file);
    ApiResponse.success({ res, data: { file } });
  } catch {
    ApiResponse.error({ res, statusCode: 503, message: 'No se pudo generar la copia. Revisa la configuración de mongodump.' });
  } finally { backupInProgress = false; }
});

export default router;
