import { Router } from 'express';
import {
  getTools,
  getNearbyTools,
  getOwnTools,
  getToolCategories,
  reportTool,
  getToolById,
  getToolAvailability,
  createTool,
  updateTool,
  deleteTool
} from '../controllers/toolController';
import { authenticateJWT } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateJWT);
router.get('/', getTools);
router.get('/categories', getToolCategories);
router.get('/mine', getOwnTools);
router.get('/nearby', getNearbyTools);
router.get('/:id', getToolById);
router.get('/:id/availability', getToolAvailability);

// Rutas protegidas (creación, edición y borrado)
router.post('/', createTool);
router.post('/:id/report', reportTool);
router.put('/:id', updateTool);
router.delete('/:id', deleteTool);

export default router;

