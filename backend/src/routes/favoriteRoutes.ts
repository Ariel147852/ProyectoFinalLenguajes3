import { Router } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { authenticateJWT, AuthenticatedRequest } from '../middlewares/authMiddleware';
import { Favorite } from '../models/Favorite';
import { Tool } from '../models/Tool';
import { notifyDataChanged } from '../config/socket';
import { ApiResponse } from '../views/apiResponse';

const router = Router();
router.use(authenticateJWT);
router.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const favorites = await Favorite.find({ accountId: req.user!.id }).sort({ createdAt: -1 }).select('toolId').lean();
    const ids = favorites.map(item => item.toolId);
    const tools = await Tool.find({ _id: { $in: ids }, activa: true })
      .select('nombre categoria descripcion imagenes direccionZona activa estadoFisico maxDiasPrestamo').lean();
    const byId = new Map(tools.map(tool => [String(tool._id), tool]));
    ApiResponse.success({ res, data: ids.flatMap(id => byId.has(String(id)) ? [byId.get(String(id))] : []) });
  } catch (error) { next(error); }
});

router.put('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const id = req.params.id;
    const active = req.body?.active;
    if (typeof id !== 'string' || !isObjectIdOrHexString(id) || typeof active !== 'boolean') {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Favorito inválido' });
    }
    const filter = { accountId: req.user!.id, toolId: id };
    if (active) {
      if (!await Tool.exists({ _id: id, activa: true })) {
        return void ApiResponse.error({ res, statusCode: 404, message: 'Herramienta no disponible' });
      }
      try {
        await Favorite.updateOne(filter, { $setOnInsert: filter }, { upsert: true });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    } else {
      await Favorite.deleteOne(filter);
    }
    notifyDataChanged('favorites', { users: [filter.accountId] });
    ApiResponse.success({ res });
  } catch (error) { next(error); }
});
export default router;
