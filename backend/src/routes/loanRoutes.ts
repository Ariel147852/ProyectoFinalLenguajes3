import loanProgressRoutes from './loanProgressRoutes';
import { Router } from 'express';
import {
  requestLoan,
  cancelLoan,
  respondToLoan,
  getMyBorrowerLoans,
  getMyLenderLoans,
  subirComprobantePago,
  validarPagoPrestamo
} from '../controllers/loanController';
import { authenticateJWT } from '../middlewares/authMiddleware';

const router = Router();

// Todas las operaciones de préstamos requieren autenticación JWT
router.use(authenticateJWT);

router.post('/request', requestLoan);
router.patch('/:id/respond', respondToLoan);
router.patch('/:id/cancel', cancelLoan);
router.use('/:id/progress', loanProgressRoutes);
router.get('/my-borrowed', getMyBorrowerLoans);
router.get('/my-lent', getMyLenderLoans);
router.post('/:id/comprobante-pago', subirComprobantePago);
router.patch('/:id/validar-pago', validarPagoPrestamo);

export default router;

