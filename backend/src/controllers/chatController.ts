import { Response, NextFunction } from 'express';
import { ChatMessage } from '../models/ChatMessage';
import { ApiResponse } from '../views/apiResponse';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';

export const getRecentMessages = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { sala = 'comunidad_general', limit = 50 } = req.query;
    const room = String(sala);

    if (room.startsWith('dm_')) {
      const peerId = room.slice(3);
      const isParticipant = req.user?.id === peerId;
      const isAdmin = req.user?.rol === 'admin';
      if (!isParticipant && !isAdmin) {
        ApiResponse.error({
          res,
          statusCode: 403,
          message: 'No puedes ver esta conversación privada'
        });
        return;
      }
    }

    const messages = await ChatMessage.find({ sala: room })
      .sort({ createdAt: -1 })
      .limit(Number(limit))
      .populate('usuarioId', 'nombre email rol reputacionPromedio');

    // Invertir para que lleguen en orden cronológico (antiguos arriba, nuevos abajo)
    ApiResponse.success({
      res,
      data: messages.reverse()
    });
  } catch (error) {
    next(error);
  }
};

