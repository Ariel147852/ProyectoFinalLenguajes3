import { Router } from 'express';
import { getRecentMessages } from '../controllers/chatController';
import { authenticateJWT } from '../middlewares/authMiddleware';

const router = Router();

// Historial del chat comunitario y de las salas privadas admin ↔ usuario
router.get('/history', authenticateJWT, getRecentMessages);

export default router;

