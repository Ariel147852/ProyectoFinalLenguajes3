import { API_BASE_URL, API_ORIGIN } from '../api-endpoints';
import { effect, Injectable, OnDestroy } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { io, Socket } from 'socket.io-client';
import { auditTime, BehaviorSubject, filter, merge, Observable, Subject } from 'rxjs';
import { ChatMessage, ChatContentType } from '../models/chat.model';
import { AuthService } from './auth.service';
import { ApiResponse } from '../models/api.model';

type LiveData = 'payments' | 'users' | 'loans' | 'availability' | 'tools' | 'subscription';

export interface DirectChatRequest {
  userId: string;
  nombre: string;
}

/** Sala privada entre el administrador y un usuario. */
export function directRoomId(userId: string): string {
  return `dm_${userId}`;
}

@Injectable({
  providedIn: 'root'
})
export class ChatService implements OnDestroy {
  private socket: Socket;
  private readonly SOCKET_URL = API_ORIGIN || window.location.origin;
  private readonly API_URL = `${API_BASE_URL}/chat`;

  private messageSubject = new Subject<ChatMessage>();
  public message$ = this.messageSubject.asObservable();

  private rooms = new Set<string>();
  private connectedName?: string;
  private token: string | null | undefined;
  private dataChanged = new Subject<LiveData>();
  private reconnected = new Subject<void>();
  private isConnectedSubject = new BehaviorSubject<boolean>(false);
  public isConnected$ = this.isConnectedSubject.asObservable();

  private openDirectSubject = new Subject<DirectChatRequest>();
  public openDirect$ = this.openDirectSubject.asObservable();

  constructor(private http: HttpClient, authService: AuthService) {
    this.socket = io(this.SOCKET_URL, {
      autoConnect: false,
      reconnection: true,
      transports: ['websocket', 'polling']
    });

    this.socket.on('connect', () => {
      console.log('[WebSocket Client] Conectado exitosamente');
      this.isConnectedSubject.next(true);
      for (const room of this.rooms) this.socket.emit('join_room', room);
      this.reconnected.next();
    });

    this.socket.on('disconnect', () => {
      console.log('[WebSocket Client] Desconectado');
      this.isConnectedSubject.next(false);
    });

    this.socket.on('receive_message', (msg: ChatMessage) => {
      this.messageSubject.next(msg);
    });

    this.socket.on('data_changed', (topic: LiveData) => this.dataChanged.next(topic));

    effect(() => {
      const user = authService.currentUser();
      const token = user ? authService.getToken() : null;
      const sessionChanged = token !== this.token;
      if (!sessionChanged && user?.nombre === this.connectedName) return;
      this.socket.disconnect();
      this.token = token;
      this.connectedName = user?.nombre;
      if (sessionChanged) {
        this.rooms.clear();
        if (token && user) {
          this.joinRoom('comunidad_general');
          const id = user.id || (user as { _id?: string })._id;
          if (id) this.joinRoom(directRoomId(id));
        }
      }
      if (token) {
        this.socket.auth = { token };
        this.socket.connect();
      }
    });
  }

  changes(...topics: LiveData[]): Observable<LiveData | void> {
    return merge(
      this.dataChanged.pipe(filter(topic => topics.includes(topic))),
      this.reconnected
    ).pipe(auditTime(100));
  }

  joinRoom(sala: string): void {
    this.rooms.add(sala);
    if (this.socket.connected) this.socket.emit('join_room', sala);
  }

  /** Abre el chat vecinal en la conversación privada con ese usuario. */
  openDirectChat(userId: string, nombre: string): void {
    if (!userId) return;
    this.openDirectSubject.next({ userId, nombre });
  }

  getHistory(sala: string = 'comunidad_general'): Observable<ApiResponse<ChatMessage[]>> {
    return this.http.get<ApiResponse<ChatMessage[]>>(`${this.API_URL}/history?sala=${sala}`);
  }

  sendMessage(payload: {
    mensaje?: string;
    tipoContenido?: ChatContentType;
    mediaUrl?: string;
    sala?: string;
  }): void {
    const text = payload.mensaje?.trim() || '';
    const media = payload.mediaUrl?.trim() || '';

    // Debe contener texto o archivo multimedia
    if (!text && !media) return;

    this.socket.emit('send_message', {
      mensaje: text,
      tipoContenido: payload.tipoContenido || (media ? 'imagen' : 'texto'),
      mediaUrl: media,
      sala: payload.sala || 'comunidad_general'
    });
  }

  ngOnDestroy(): void {
    if (this.socket) {
      this.socket.disconnect();
    }
  }
}
