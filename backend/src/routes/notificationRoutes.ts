import { Router } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { authenticateJWT, AuthenticatedRequest } from '../middlewares/authMiddleware';
import { Notification } from '../models/Notification';
import { notifyDataChanged } from '../config/socket';
import { ApiResponse } from '../views/apiResponse';

const router = Router();
router.use(authenticateJWT);

router.get('/unread', async (req: AuthenticatedRequest, res, next) => {
  try {
    const count = await Notification.countDocuments({ accountId: req.user!.id, readAt: null });
    res.set('Cache-Control', 'no-store');
    ApiResponse.success({ res, data: count });
  } catch (error) { next(error); }
});

router.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const accountId = req.user!.id;
    const before = req.query.before;
    if (before != null && (typeof before !== 'string' || !isObjectIdOrHexString(before))) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Cursor inválido' });
    }
    const cursor = before ? await Notification.findOne({ _id: before, accountId }).select('createdAt').lean() : null;
    if (before && !cursor) return void ApiResponse.error({ res, statusCode: 404, message: 'Notificación no encontrada' });
    const [items, unread] = await Promise.all([
      Notification.find({
        accountId,
        ...(cursor ? { $or: [{ createdAt: { $lt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }] } : {})
      }).sort({ createdAt: -1, _id: -1 }).limit(51).select('-accountId -eventKey').lean(),
      Notification.countDocuments({ accountId, readAt: null })
    ]);
    res.set('Cache-Control', 'no-store');
    ApiResponse.success({ res, data: { items: items.slice(0, 50), unread, hasMore: items.length > 50 } });
  } catch (error) { next(error); }
});

router.patch('/read', async (req: AuthenticatedRequest, res, next) => {
  try {
    const accountId = req.user!.id;
    const id = req.body?.id;
    if (id !== undefined && (typeof id !== 'string' || !isObjectIdOrHexString(id))) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Notificación inválida' });
    }
    const result = await Notification.updateMany({
      accountId, readAt: null, ...(id ? { _id: id } : {})
    }, { $set: { readAt: new Date() } });
    if (result.modifiedCount) notifyDataChanged('notifications', { users: [accountId] });
    ApiResponse.success({ res });
  } catch (error) { next(error); }
});

export default router;
