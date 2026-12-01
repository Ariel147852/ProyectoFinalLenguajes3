import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { ENV } from '../config/env';
import { ApiResponse } from '../views/apiResponse';
import { User } from '../models/User';

export interface AuthUserPayload {
  id: string;
  email: string;
  rol: 'user' | 'admin';
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUserPayload;
}

export const authenticateJWT = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    ApiResponse.error({
      res,
      statusCode: 401,
      message: 'Acceso no autorizado: No se proporcionó token JWT'
    });
    return;
  }

  const token = authHeader.split(' ')[1];

  let decoded: AuthUserPayload;
  try {
    decoded = jwt.verify(token, ENV.JWT_SECRET) as AuthUserPayload;
  } catch {
    ApiResponse.error({ res, statusCode: 401, message: 'Token JWT inválido o expirado' });
    return;
  }

  try {
    const user = await User.findOne({ _id: decoded.id, activo: true }).select('email rol');
    if (!user) {
      ApiResponse.error({ res, statusCode: 401, message: 'La sesión ya no es válida' });
      return;
    }

    req.user = { id: user.id, email: user.email, rol: user.rol };
    next();
  } catch (error) {
    next(error);
  }
};
