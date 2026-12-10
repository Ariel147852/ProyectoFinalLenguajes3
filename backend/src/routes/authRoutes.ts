import { Router } from 'express';
import {
  register,
  login,
  getProfile,
  getSession,
  updateProfile,
  getDatosFinancieros,
  updateDatosFinancieros,
} from '../controllers/authController';
import { getVerificationDeliveryStatus, sendVerificationCode, verifyCode } from '../controllers/verificationController';
import { authenticateJWT } from '../middlewares/authMiddleware';

const router = Router();

router.post('/send-verification-code', sendVerificationCode);
router.post('/verification-status', getVerificationDeliveryStatus);
router.post('/verify-code', verifyCode);
router.post('/register', register);
router.post('/login', login);
router.get('/session', authenticateJWT, getSession);
router.get('/profile', authenticateJWT, getProfile);
router.patch('/profile', authenticateJWT, updateProfile);
router.get('/datos-financieros', authenticateJWT, getDatosFinancieros);
router.put('/datos-financieros', authenticateJWT, updateDatosFinancieros);

export default router;

