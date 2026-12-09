import { Router } from 'express';
import authRoutes from './authRoutes';
import toolRoutes from './toolRoutes';
import loanRoutes from './loanRoutes';
import adminRoutes from './adminRoutes';
import chatRoutes from './chatRoutes';
import paymentRoutes from './paymentRoutes';

import loanChatRoutes from './loanChatRoutes';

import notificationRoutes from './notificationRoutes';
import favoriteRoutes from './favoriteRoutes';

const apiRouter = Router();
apiRouter.use('/notifications', notificationRoutes);
apiRouter.use('/favorites', favoriteRoutes);
apiRouter.use('/loan-chat', loanChatRoutes);

apiRouter.use('/auth', authRoutes);
apiRouter.use('/tools', toolRoutes);
apiRouter.use('/loans', loanRoutes);
apiRouter.use('/admin', adminRoutes);
apiRouter.use('/chat', chatRoutes);
apiRouter.use('/payments', paymentRoutes);

apiRouter.get('/health', (req, res) => {
  res.json({
    status: 'online',
    project: 'Tool Library API',
    timestamp: new Date().toISOString()
  });
});

export default apiRouter;

