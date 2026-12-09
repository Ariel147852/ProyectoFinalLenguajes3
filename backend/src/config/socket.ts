import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { ENV } from './env';
import { User } from '../models/User';
import { notifyDirectMessage } from '../services/notificationService';
import { ChatMessage, ChatContentType } from '../models/ChatMessage';

import { Loan } from '../models/Loan';
import { isObjectIdOrHexString } from 'mongoose';

type LiveData = 'admin-operations' | 'categories' | 'loan-progress' | 'notifications' | 'favorites' | 'profile' | 'user-names' | 'loan-chat' | 'loan-chat-list' | 'payments' | 'users' | 'loans' | 'availability' | 'tools' | 'subscription';

let socketServer: SocketIOServer | undefined;

export function notifyDataChanged(
  topic: LiveData,
  { admins = false, users = [] }: { admins?: boolean; users?: string[] } = {}
): void {
  const rooms = users.map(id => `account:${id}`);
  if (admins) rooms.push('accounts:admins');
  if (topic === 'tools' || topic === 'availability' || topic === 'user-names' || topic === 'categories') rooms.push('accounts:tools');
  if (rooms.length) socketServer?.to(rooms).emit('data_changed', topic);
}

export function emitToAccount(id: string, event: string, payload: object): void {
  const server = socketServer;
  if (!server) return;
  const room = server.sockets.adapter.rooms.get(`account:${id}`);
  for (const socketId of room ?? []) {
    const socket = server.sockets.sockets.get(socketId);
    if (socket?.data.user.rol === 'user' && socket.data.expiresAt > Date.now()) socket.emit(event, payload);
  }
}

export function disconnectAccount(id: string): void {
  socketServer?.in(`account:${id}`).disconnectSockets(true);
}

export function onlineAccount(id: string): boolean {
  return Boolean(socketServer?.sockets.adapter.rooms.get(`account:${id}`)?.size);
}

async function publishPresence(id: string): Promise<void> {
  try {
    const loans = await Loan.find({ $or: [{ propietarioId: id }, { solicitanteId: id }] })
      .select('propietarioId solicitanteId').lean();
    const peers = [...new Set(loans.map(loan =>
      String(String(loan.propietarioId) === id ? loan.solicitanteId : loan.propietarioId)))];
    notifyDataChanged('loan-chat-list', { users: peers });
  } catch (error) {
    console.error('Error al actualizar presencia', error);
  }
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
      const { id, exp } = jwt.verify(socket.handshake.auth.token, ENV.JWT_SECRET) as { id: string; exp: number };
      socket.data.expiresAt = exp * 1000;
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
    if (io.sockets.adapter.rooms.get(`account:${user.id}`)?.size === 1) void publishPresence(user.id);
    let lastTyping = 0;
    socket.on('loan_chat_typing', async (id: unknown) => {
      if (typeof id !== 'string' || !isObjectIdOrHexString(id) ||
          Date.now() >= socket.data.expiresAt || Date.now() - lastTyping < 700) return;
      lastTyping = Date.now();
      try {
        if (user.rol !== 'user' || !await User.exists({ _id: user.id, activo: true })) return;
        const loan = await Loan.findOne({
          _id: id, $or: [{ propietarioId: user.id }, { solicitanteId: user.id }]
        }).select('propietarioId solicitanteId').lean();
        if (!loan || !socket.connected) return;
        const recipient = String(String(loan.propietarioId) === user.id ? loan.solicitanteId : loan.propietarioId);
        emitToAccount(recipient, 'loan_chat_typing', { loanId: id });
      } catch (error) {
        console.error('Error en indicador de escritura', error);
      }
    });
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
        notifyDataChanged('admin-operations', { admins: true });
        if (sala.startsWith('dm_')) {
          void notifyDirectMessage(user, sala.slice(3), nuevoMensaje.id)
            .catch(error => console.error('Error al notificar mensaje directo', error));
        }
        console.log(`[WebSocket] Mensaje (${tipoContenido}) de ${user.nombre} emitido a sala ${sala}`);
      } catch (error) {
        console.error('[WebSocket Error] Error al guardar/emitir mensaje:', error);
        socket.emit('error_message', { error: 'No se pudo enviar el mensaje o archivo multimedia' });
      }
    });

    socket.on('disconnect', () => {
      if (!onlineAccount(user.id)) void publishPresence(user.id);
      console.log(`[WebSocket] Cliente desconectado: ${socket.id}`);
    });
  });

  return io;
};
