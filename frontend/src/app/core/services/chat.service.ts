import { API_BASE_URL, API_ORIGIN } from '../api-endpoints';
import { effect, Injectable, OnDestroy } from '@angular/core';
import { Router } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { io, Socket } from 'socket.io-client';
import { auditTime, BehaviorSubject, filter, merge, Observable, Subject } from 'rxjs';
import { ChatMessage, ChatContentType, LoanConversation, LoanChatMessage } from '../models/chat.model';
import { AuthService } from './auth.service';
import { ApiResponse } from '../models/api.model';

type LiveData = 'admin-operations' | 'categories' | 'loan-progress' | 'notifications' | 'favorites' | 'profile' | 'user-names' | 'loan-chat' | 'loan-chat-list' | 'payments' | 'users' | 'loans' | 'availability' | 'tools' | 'subscription';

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
  private readonly LOAN_URL = `${API_BASE_URL}/loan-chat`;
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

  private readonly openLoanSubject = new Subject<string>();
  readonly openLoan$ = this.openLoanSubject.asObservable();
  private readonly loanActivity = new Subject<{ loanId: string; kind: 'typing' | 'message' | 'status'; text: string }>();
  readonly loanActivity$ = this.loanActivity.asObservable();

  openLoan(id: string): void {
    this.openLoanSubject.next(id);
  }

  getLoanConversations(): Observable<ApiResponse<LoanConversation[]>> {
    return this.http.get<ApiResponse<LoanConversation[]>>(this.LOAN_URL);
  }

  getLoanHistory(id: string, before?: string): Observable<ApiResponse<LoanChatMessage[]>> {
    return this.http.get<ApiResponse<LoanChatMessage[]>>(`${this.LOAN_URL}/${id}`, {
      params: before ? { before } : {}
    });
  }

  getLoanAttachment(id: string, messageId: string): Observable<Blob> {
    return this.http.get(`${this.LOAN_URL}/${id}/media/${messageId}`, { responseType: 'blob' });
  }

  searchLoan(id: string, q: string) {
    return this.http.get<ApiResponse<LoanChatMessage[]>>(`${this.LOAN_URL}/${id}/search`, { params: { q } });
  }

  archiveLoan(id: string, active: boolean) {
    return this.http.put(`${this.LOAN_URL}/${id}/archive`, { active });
  }

  sendLoanMessage(id: string, text: string, attachment: { tipo: ChatContentType; url: string; name: string } | undefined,
    options: { clientId: string; replyTo?: string; location?: { lat: number; lng: number } }): Observable<ApiResponse<{ _id: string }>> {
    return this.http.post<ApiResponse<{ _id: string }>>(`${this.LOAN_URL}/${id}`, {
      ...options, text, tipoContenido: attachment?.tipo ?? 'texto', mediaUrl: attachment?.url ?? '', filename: attachment?.name
    });
  }

  readLoanMessages(id: string, through: string): Observable<unknown> {
    return this.http.patch(`${this.LOAN_URL}/${id}/read`, { through });
  }

  loanTyping(id: string): void {
    if (this.socket.connected) this.socket.volatile.emit('loan_chat_typing', id);
  }

  constructor(private http: HttpClient, authService: AuthService, router: Router) {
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

    this.socket.on('disconnect', reason => {
      console.log('[WebSocket Client] Desconectado');
      this.isConnectedSubject.next(false);
      if (reason === 'io server disconnect' && authService.isAuthenticated()) {
        authService.logout();
        void router.navigate(['/login']);
      }
    });

    this.socket.on('receive_message', (msg: ChatMessage) => {
      this.messageSubject.next(msg);
    });

    this.socket.on('loan_chat_typing', ({ loanId }) => this.loanActivity.next({ loanId, kind: 'typing', text: '' }));
    this.socket.on('loan_chat_message', ({ loanId }) => this.loanActivity.next({ loanId, kind: 'message', text: 'Nuevo mensaje de préstamo' }));
    this.socket.on('loan_status', ({ loanId, text }) => this.loanActivity.next({ loanId, text, kind: 'status' }));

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
          if (user.rol === 'admin') this.joinRoom('comunidad_general');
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
