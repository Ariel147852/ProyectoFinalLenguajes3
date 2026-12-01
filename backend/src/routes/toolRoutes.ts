import { Router } from 'express';
import {
  getTools,
  getNearbyTools,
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
router.get('/nearby', getNearbyTools);
router.get('/:id', getToolById);
router.get('/:id/availability', getToolAvailability);

// Rutas protegidas (creación, edición y borrado)
router.post('/', createTool);
router.put('/:id', updateTool);
router.delete('/:id', deleteTool);

export default router;

