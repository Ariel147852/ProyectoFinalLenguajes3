import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { ENV } from './env';
import { User } from '../models/User';
import { ChatMessage, ChatContentType } from '../models/ChatMessage';

type LiveData = 'payments' | 'users' | 'loans' | 'availability' | 'tools' | 'subscription';

let socketServer: SocketIOServer | undefined;

export function notifyDataChanged(
  topic: LiveData,
  { admins = false, users = [] }: { admins?: boolean; users?: string[] } = {}
): void {
  const rooms = users.map(id => `account:${id}`);
  if (admins) rooms.push('accounts:admins');
  if (topic === 'tools' || topic === 'availability') rooms.push('accounts:tools');
  if (rooms.length) socketServer?.to(rooms).emit('data_changed', topic);
}

export const initSocket = (httpServer: HttpServer): SocketIOServer => {
  const io = new SocketIOServer(httpServer, {
    maxHttpBufferSize: 1e7, // 10MB para soportar imágenes y videos en base64/buffer
    cors: {
      origin: '*',
      methods: ['GET', 'POST']
    }
  });

  socketServer = io;

  io.use(async (socket, next) => {
    try {
      const { id } = jwt.verify(socket.handshake.auth.token, ENV.JWT_SECRET) as { id: string };
      const user = await User.findOne({ _id: id, activo: true }).select('nombre rol');
      if (!user) return next(new Error('Sesión inválida'));
      socket.data.user = { id: user.id, nombre: user.nombre, rol: user.rol };
      next();
    } catch {
      next(new Error('Sesión inválida'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const user = socket.data.user;
    socket.join('accounts:tools');
    if (user) {
      socket.join(`account:${user.id}`);
      if (user.rol === 'admin') socket.join('accounts:admins');
    }
    const canAccess = (room: string): boolean =>
      !!user && (room === 'comunidad_general' || room === `dm_${user.id}` ||
      (user.rol === 'admin' && typeof room === 'string' && /^dm_[a-f0-9]{24}$/i.test(room)));
    console.log(`[WebSocket] Cliente conectado: ${socket.id}`);

    // Unirse a una sala (por defecto comunidad_general)
    socket.on('join_room', (sala: string = 'comunidad_general') => {
      if (!canAccess(sala)) return;
      socket.join(sala);
      console.log(`[WebSocket] Socket ${socket.id} se unió a la sala: ${sala}`);
    });

    // Enviar y persistir mensaje con soporte de multimedia
    socket.on('send_message', async (data: {
      mensaje?: string;
      tipoContenido?: ChatContentType;
      mediaUrl?: string;
      sala?: string;
    }) => {
      try {
        const {
          mensaje = '',
          tipoContenido = 'texto',
          mediaUrl = '',
          sala = 'comunidad_general'
        } = data;

        // Debe haber texto o multimedia
        if (!canAccess(sala)) return;
        if (!mensaje.trim() && !mediaUrl.trim()) {
          return;
        }

        // Guardar mensaje en MongoDB
        const nuevoMensaje = await ChatMessage.create({
          usuarioId: user.id,
          nombreUsuario: user.nombre,
          rolUsuario: user.rol,
          mensaje: mensaje.trim(),
          tipoContenido,
          mediaUrl: mediaUrl.trim(),
          sala
        });

        // Emitir en tiempo real a todos los clientes de la sala
        io.to(sala).emit('receive_message', nuevoMensaje);
        console.log(`[WebSocket] Mensaje (${tipoContenido}) de ${user.nombre} emitido a sala ${sala}`);
      } catch (error) {
        console.error('[WebSocket Error] Error al guardar/emitir mensaje:', error);
        socket.emit('error_message', { error: 'No se pudo enviar el mensaje o archivo multimedia' });
      }
    });

    socket.on('disconnect', () => {
      console.log(`[WebSocket] Cliente desconectado: ${socket.id}`);
    });
  });

  return io;
};
