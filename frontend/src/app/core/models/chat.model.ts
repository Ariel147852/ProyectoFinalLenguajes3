export type ChatContentType = 'texto' | 'imagen' | 'video' | 'audio' | 'archivo';

export interface LoanConversation {
  id: string;
  peerName: string;
  toolName: string;
  online: boolean;
  status: string;
  paymentStatus: string;
  start: string;
  end: string;
  unread: number;
  archived?: boolean;
  owner?: boolean;
}

interface LoanMessageDetails {
  filename?: string;
  reply?: { messageId: string; excerpt: string };
  location?: { lat: number; lng: number };
  read?: boolean;
}

export interface LoanChatMessage extends LoanMessageDetails {
  _id: string;
  senderId: string;
  text: string;
  createdAt: string;
  tipoContenido?: ChatContentType;
}

export interface ChatMessage extends LoanMessageDetails {
  _id?: string;
  usuarioId: string | { _id: string; nombre: string; email?: string; rol?: string };
  nombreUsuario: string;
  rolUsuario: 'user' | 'admin';
  mensaje?: string;
  tipoContenido?: ChatContentType;
  mediaUrl?: string;
  hasAttachment?: boolean;
  sala: string;
  createdAt?: string;
  updatedAt?: string;
}
