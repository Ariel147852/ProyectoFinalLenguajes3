import {
  Component,
  computed,
  effect,
  untracked,
  OnInit,
  OnDestroy,
  signal,
  ViewChild,
  ElementRef,
  ChangeDetectorRef,
  HostListener
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { fromEvent, Subscription } from 'rxjs';
import { ChatService, directRoomId } from '../../../core/services/chat.service';
import { AuthService } from '../../../core/services/auth.service';
import { AdminService } from '../../../core/services/admin.service';
import { ChatMessage, LoanConversation, LoanChatMessage } from '../../../core/models/chat.model';
import { User } from '../../../core/models/user.model';

export interface PendingMedia {
  tipo: 'imagen' | 'video' | 'audio' | 'archivo';
  url: string;
  name: string;
}

export interface LightboxData {
  tipo: 'imagen' | 'video';
  url: string;
  caption?: string;
  author?: string;
  time?: string;
}

@Component({
  selector: 'app-chat-widget',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './chat-widget.html',
  styleUrls: ['./chat-widget.css']
})
export class ChatWidgetComponent implements OnInit, OnDestroy {
  @ViewChild('messagesScroll') private messagesScrollContainer!: ElementRef;
  @ViewChild('fileInput') private fileInputRef!: ElementRef<HTMLInputElement>;

  isOpen = signal<boolean>(false);
  isConnected = signal<boolean>(false);
  messages = signal<ChatMessage[]>([]);
  newMessage = '';
  unreadCount = signal<number>(0);

  // Canales: comunidad y chat privado con cada vecino (admin) o con administración
  currentRoom = signal<string>('comunidad_general');
  peerName = signal<string>('');
  neighbors = signal<User[]>([]);
  unreadByRoom = signal<Record<string, number>>({});

  loans = signal<LoanConversation[]>([]);
  showArchived = signal(false);
  requestedLoans = computed(() => this.loans().filter(loan => !loan.owner && !!loan.archived === this.showArchived()));
  offeredLoans = computed(() => this.loans().filter(loan => loan.owner && !!loan.archived === this.showArchived()));
  replyTo = signal<ChatMessage | null>(null);
  location = signal<{ lat: number; lng: number } | null>(null);
  searchResults = signal<ChatMessage[] | null>(null);
  searchText = '';
  recording = signal(false);
  private searchRequest?: Subscription;
  private recorder?: MediaRecorder;
  private recordingStream?: MediaStream;
  private voiceAttempt = 0;
  private pendingSend?: { id: string; clientId: string; text: string; media?: PendingMedia; replyTo?: string; location?: { lat: number; lng: number } };
  activeLoan = computed(() => this.loans().find(loan => this.currentRoom() === this.loanRoom(loan.id)));
  loanUnread = computed(() => this.loans().reduce((total, loan) => total + loan.unread, 0));
  pendingNotices = signal<Record<string, string>>({});
  noticeCount = computed(() => Object.keys(this.pendingNotices()).length);
  latestNotice = signal('');
  loanTyping = signal(false);
  loanError = signal('');
  loanSaving = signal(false);
  hasOlder = signal(false);
  loadingOlder = signal(false);

  private requestedLoan = '';
  private loanListRequest?: Subscription;
  private loanSendRequest?: Subscription;
  private olderRequest?: Subscription;
  private mediaRequests = new Subscription();
  private readonly mediaUrls = new Map<string, string>();
  private readonly loadingMedia = new Set<string>();
  private typingTimer?: ReturnType<typeof setTimeout>;

  // Multimedia adjunta pendiente de envío
  pendingMedia = signal<PendingMedia | null>(null);
  uploadError = signal<string>('');

  // Vista en Pantalla Completa (Lightbox)
  activeLightbox = signal<LightboxData | null>(null);

  private historyRequest?: Subscription;
  private neighborsRequest?: Subscription;
  private subscriptions: Subscription = new Subscription();

  constructor(
    public chatService: ChatService,
    public authService: AuthService,
    private adminService: AdminService,
    private cdr: ChangeDetectorRef
  ) {
    const sessionId = computed(() => this.myId());
    effect(() => {
      const id = sessionId();
      const isAdmin = this.authService.isAdmin();
      this.historyRequest?.unsubscribe();
      this.neighborsRequest?.unsubscribe();
      this.isOpen.set(false);
      this.resetLoanRoom();
      this.loanListRequest?.unsubscribe();
      this.loanSendRequest?.unsubscribe();
      this.loanSaving.set(false);
      this.loans.set([]);
      this.showArchived.set(false);
      this.requestedLoan = '';
      this.pendingNotices.set({});
      this.latestNotice.set('');
      this.currentRoom.set(isAdmin ? 'comunidad_general' : '');
      this.peerName.set('');
      this.messages.set([]);
      this.neighbors.set([]);
      this.unreadCount.set(0);
      this.unreadByRoom.set({});
      this.newMessage = '';
      this.cancelPendingMedia();
      this.closeLightbox();
      untracked(() => {
        if (!id) return;
        if (isAdmin) {
          this.loadHistory('comunidad_general');
          this.loadNeighbors();
        } else {
          this.loadLoans();
        }
      });
    });
  }

  ngOnInit(): void {
    // 2. Suscribirse a mensajes entrantes por WebSocket en tiempo real
    const msgSub = this.chatService.message$.subscribe((newMsg: ChatMessage) => {
      // Filtrar mensajes que correspondan a la sala activa actual
      const msgRoom = newMsg.sala || 'comunidad_general';
      if (!this.authService.isAdmin() && msgRoom !== directRoomId(this.myId())) return;
      if (msgRoom === this.currentRoom()) {
        this.messages.update((list) => [...list, newMsg]);
        this.scrollToBottom();
        this.cdr.markForCheck();
      }

      const watching = this.isOpen() && msgRoom === this.currentRoom();
      if (!watching) {
        this.unreadCount.update((c) => c + 1);
        this.unreadByRoom.update((map) => ({
          ...map,
          [msgRoom]: (map[msgRoom] || 0) + 1
        }));
      }
    });

    const connSub = this.chatService.isConnected$.subscribe((connected: boolean) => {
      this.isConnected.set(connected);
      this.cdr.markForCheck();
    });

    const openSub = this.chatService.openDirect$.subscribe(({ userId, nombre }) => {
      if (!this.authService.isAdmin()) {
        if (userId === this.myId()) {
          this.isOpen.set(true);
          this.openAdminChat();
        }
        return;
      }
      this.isOpen.set(true);
      this.unreadCount.set(0);
      if (this.authService.isAdmin()) this.loadNeighbors();
      this.onRoomChange(directRoomId(userId), nombre);
      this.cdr.markForCheck();
    });

    this.subscriptions.add(msgSub);
    this.subscriptions.add(connSub);
    this.subscriptions.add(openSub);
    this.subscriptions.add(this.chatService.openLoan$.subscribe(id => {
      if (!this.authService.isAuthenticated() || this.authService.isAdmin()) return;
      this.isOpen.set(true);
      this.openLoan(id);
    }));
    this.subscriptions.add(this.chatService.changes('loan-chat', 'loan-chat-list', 'loans', 'tools', 'user-names')
      .subscribe(() => this.loadLoans()));
    this.subscriptions.add(this.chatService.changes('loan-chat').subscribe(() => {
      if (this.isOpen() && this.activeLoan()) this.loadHistory();
    }));
    this.subscriptions.add(this.chatService.loanActivity$.subscribe(event => {
      if (this.authService.isAdmin() || !this.authService.isAuthenticated()) return;
      const watching = this.isOpen() && this.activeLoan()?.id === event.loanId && !document.hidden;
      if (event.kind === 'status') {
        if (!watching) this.pendingNotices.update(notices => ({ ...notices, [event.loanId]: event.text }));
        this.latestNotice.set(event.text);
      } else if (event.kind === 'message' && !watching) {
        this.latestNotice.set(event.text);
      } else if (event.kind === 'typing' && watching) {
        this.loanTyping.set(true);
        clearTimeout(this.typingTimer);
        this.typingTimer = setTimeout(() => this.loanTyping.set(false), 2500);
      }
    }));
    this.subscriptions.add(fromEvent(document, 'visibilitychange').subscribe(() => {
      if (!document.hidden && this.isOpen() && this.activeLoan()) this.loadHistory();
    }));
    this.subscriptions.add(this.chatService.changes('users').subscribe(() => {
      if (this.authService.isAdmin()) this.loadNeighbors();
      if (this.authService.isAuthenticated() && !this.activeLoan()) this.loadHistory();
    }));

  }

  loadNeighbors(): void {
    this.neighborsRequest?.unsubscribe();
    this.neighborsRequest = this.adminService.getUsers().subscribe({
      next: (res) => {
        if (!res.success || !res.data) return;
        const me = this.myId();
        const list = res.data.filter((u) => this.personId(u) && this.personId(u) !== me);
        this.neighbors.set(list);
        list.forEach((u) => this.chatService.joinRoom(directRoomId(this.personId(u))));
        this.cdr.markForCheck();
      }
    });
  }

  personId(user: User | { id?: string; _id?: string }): string {
    return user.id || (user as { _id?: string })._id || '';
  }

  myId(): string {
    const user = this.authService.currentUser();
    if (!user) return '';
    return this.personId(user);
  }

  roomTitle(): string {
    if (this.currentRoom() === 'comunidad_general') return 'Chat Vecinal';
    const loan = this.activeLoan();
    if (loan) return loan.peerName;
    if (!this.currentRoom()) return 'Chat Vecinal';
    if (this.peerName()) return this.peerName();
    return 'Chat con administración';
  }

  unreadFor(roomId: string): number {
    return this.unreadByRoom()[roomId] || 0;
  }

  onRoomChange(newRoomId: string, label?: string): void {
    if (newRoomId !== this.currentRoom()) {
      this.resetLoanRoom();
      this.messages.set([]);
      this.newMessage = '';
      this.cancelPendingMedia();
    }
    this.currentRoom.set(newRoomId);
    if (label !== undefined) {
      this.peerName.set(label);
    } else if (newRoomId === 'comunidad_general') {
      this.peerName.set('');
    }
    this.chatService.joinRoom(newRoomId);
    this.unreadByRoom.update((map) => {
      if (!map[newRoomId]) return map;
      const next = { ...map };
      delete next[newRoomId];
      return next;
    });
    this.loadHistory(newRoomId);
  }

  openNeighbor(user: User): void {
    this.onRoomChange(directRoomId(this.personId(user)), user.nombre);
  }

  openAdminChat(): void {
    const id = this.myId();
    if (!id) return;
    this.requestedLoan = '';
    this.latestNotice.set('');
    this.onRoomChange(directRoomId(id), 'Administrador General');
  }

  loadHistory(sala: string = this.currentRoom()): void {
    this.historyRequest?.unsubscribe();
    const loan = this.activeLoan();
    if (loan) {
      this.loadLoanHistory(loan);
      return;
    }
    if (!sala || (!this.authService.isAdmin() && sala !== directRoomId(this.myId()))) return;
    this.historyRequest = this.chatService.getHistory(sala).subscribe({
      next: (res) => {
        if (res.success && res.data) {
          const historyIds = new Set(res.data.map((msg) => msg._id));
          this.messages.update((live) => [
            ...res.data,
            ...live.filter((msg) => !historyIds.has(msg._id))
          ]);
          this.scrollToBottom();
          this.cdr.markForCheck();
        }
      }
    });
  }

  toggleChat(): void {
    const nextState = !this.isOpen();
    this.isOpen.set(nextState);
    if (!nextState) this.stopVoice();

    if (nextState) {
      this.unreadCount.set(0);
      if (this.authService.isAdmin()) this.loadNeighbors();
      else {
        const loan = this.activeLoan();
        if (loan) this.openLoan(loan.id);
        else if (this.currentRoom()) this.openAdminChat();
        else this.loadLoans();
      }
      this.scrollToBottom();
    }
  }

  // Manejo de selección de archivo imagen/video
  onAttachClick(): void {
    if (this.fileInputRef) {
      this.fileInputRef.nativeElement.click();
    }
  }

  onFileSelected(event: Event): void {
    const target = event.target as HTMLInputElement;
    const file = target.files?.[0];
    if (!file) return;

    this.uploadError.set('');

    // Límite de tamaño: 8 MB
    const maxSizeBytes = 8 * 1024 * 1024;
    if (file.size > maxSizeBytes) {
      this.uploadError.set('El archivo excede el tamaño máximo permitido de 8 MB');
      target.value = '';
      return;
    }

    const isVideo = file.type.startsWith('video/');
    const isImage = file.type.startsWith('image/');
    const isAudio = file.type.startsWith('audio/');

    if (!this.activeLoan() && !isImage && !isVideo) {
      this.uploadError.set('Formato no compatible. Por favor sube una imagen o video.');
      target.value = '';
      return;
    }

    const room = this.currentRoom();
    const reader = new FileReader();
    reader.onload = () => {
      if (room !== this.currentRoom()) return;
      const result = String(reader.result);
      this.pendingMedia.set({
        tipo: isVideo ? 'video' : isImage ? 'imagen' : isAudio ? 'audio' : 'archivo',
        url: result.startsWith('data:;') ? result.replace('data:;', 'data:application/octet-stream;') : result,
        name: file.name
      });
      target.value = '';
      this.cdr.markForCheck();
    };
    reader.readAsDataURL(file);
  }

  cancelPendingMedia(): void {
    this.pendingMedia.set(null);
    this.uploadError.set('');
  }

  onSendMessage(): void {
    const text = this.newMessage.trim();
    const media = this.pendingMedia();

    if (!text && !media && !this.location()) return;

    if (!this.authService.isAuthenticated() || !this.isConnected()) return;

    const loan = this.activeLoan();
    if (loan) {
      if (this.loanSaving()) return;
      this.loanSaving.set(true);
      const replyTo = this.replyTo()?._id;
      const location = this.location() ?? undefined;
      const prior = this.pendingSend;
      const clientId = prior?.id === loan.id && prior.text === text && prior.media === (media ?? undefined) &&
        prior.replyTo === replyTo && prior.location === location ? prior.clientId : (crypto.randomUUID?.() ?? this.messageUUID());
      this.pendingSend = { id: loan.id, clientId, text, media: media ?? undefined, replyTo, location };
      this.loanSendRequest = this.chatService.sendLoanMessage(loan.id, text, media ?? undefined, { clientId, replyTo, location }).subscribe({
        next: () => {
          this.loanSaving.set(false);
          this.pendingSend = undefined;
          if (this.activeLoan()?.id !== loan.id) return;
          if (this.replyTo()?._id === replyTo) this.replyTo.set(null);
          if (this.location() === location) this.location.set(null);
          if (this.newMessage.trim() === text) this.newMessage = '';
          if (this.pendingMedia() === media) this.cancelPendingMedia();
          this.loadHistory();
        },
        error: () => {
          this.loanSaving.set(false);
          if (this.activeLoan()?.id === loan.id) this.uploadError.set('No se pudo enviar el mensaje o adjunto.');
        }
      });
      return;
    }
    if (!this.authService.isAdmin() && this.currentRoom() !== directRoomId(this.myId())) return;
    this.chatService.sendMessage({
      mensaje: text,
      sala: this.currentRoom(),
      tipoContenido: media ? media.tipo : 'texto',
      mediaUrl: media ? media.url : ''
    });

    this.newMessage = '';
    this.pendingMedia.set(null);
    this.uploadError.set('');
  }

  loanRoom(id: string): string {
    return 'loan:' + id;
  }

  loanStatus(loan: LoanConversation): string {
    if (loan.status === 'aprobado') return loan.paymentStatus === 'validado' ? 'Reservado' : 'Aceptado';
    return ({
      pendiente: 'Pendiente', rechazado: 'Rechazado', en_curso: 'En préstamo',
      devuelto: 'Devuelto', cancelado: 'Cancelado'
    } as Record<string, string>)[loan.status] ?? loan.status;
  }

  private loadLoans(openId?: string): void {
    if (!this.authService.isAuthenticated() || this.authService.isAdmin()) return;
    if (openId) this.requestedLoan = openId;
    this.loanListRequest?.unsubscribe();
    this.loanListRequest = this.chatService.getLoanConversations().subscribe({
      next: ({ data }) => {
        this.loans.set(data);
        const requested = this.requestedLoan;
        this.requestedLoan = '';
        if (requested) {
          if (this.isOpen() && data.some(loan => loan.id === requested)) this.openLoan(requested);
          else if (this.isOpen()) this.loanError.set('No tienes acceso a esta conversación.');
        } else if (this.currentRoom().startsWith('loan:') && !this.activeLoan()) {
          this.onRoomChange('');
        }
      },
      error: () => this.loanError.set('No se pudieron cargar los préstamos.')
    });
  }

  openLoan(id: string): void {
    if (this.authService.isAdmin() || !this.authService.isAuthenticated()) return;
    if (!this.loans().some(loan => loan.id === id)) {
      this.loadLoans(id);
      return;
    }
    this.requestedLoan = '';
    const room = this.loanRoom(id);
    if (this.currentRoom() !== room) {
      this.resetLoanRoom();
      this.messages.set([]);
      this.newMessage = '';
      this.cancelPendingMedia();
    }
    this.currentRoom.set(room);
    this.pendingNotices.update(notices => {
      const next = { ...notices };
      delete next[id];
      return next;
    });
    this.latestNotice.set('');
    this.loadHistory();
  }

  private loadLoanHistory(loan: LoanConversation): void {
    this.historyRequest = this.chatService.getLoanHistory(loan.id).subscribe({
      next: ({ data }) => {
        if (this.activeLoan()?.id !== loan.id) return;
        this.loanError.set('');
        const existing = this.messages();
        const last = existing.at(-1)?._id;
        const hasGap = data.length === 50 && !!last && last < data[0]._id;
        if (!existing.length || hasGap) this.hasOlder.set(data.length === 50);
        const loaded = data.map(message => this.displayLoanMessage(message, loan));
        const byId = new Map([...(hasGap ? [] : existing), ...loaded].map(msg => [msg._id!, msg]));
        this.messages.set([...byId.values()].sort((a, b) => a._id!.localeCompare(b._id!)));
        const latest = data.at(-1);
        if (latest && latest._id !== last) this.scrollToBottom();
        if (latest && this.isOpen() && !document.hidden) {
          this.subscriptions.add(this.chatService.readLoanMessages(loan.id, latest._id).subscribe({ error: () => {} }));
        }
      },
      error: () => {
        this.messages.set([]);
        this.loanError.set('No se pudo cargar esta conversación.');
      }
    });
  }

  loadOlder(): void {
    const loan = this.activeLoan();
    const before = this.messages()[0]?._id;
    if (!loan || !before || this.loadingOlder()) return;
    this.loadingOlder.set(true);
    this.olderRequest = this.chatService.getLoanHistory(loan.id, before).subscribe({
      next: ({ data }) => {
        this.loadingOlder.set(false);
        const node = this.messagesScrollContainer?.nativeElement as HTMLElement | undefined;
        const height = node?.scrollHeight ?? 0;
        const top = node?.scrollTop ?? 0;
        this.messages.update(messages => [...data.map(msg => this.displayLoanMessage(msg, loan)), ...messages]);
        this.hasOlder.set(data.length === 50);
        setTimeout(() => {
          if (node?.isConnected && this.activeLoan()?.id === loan.id) node.scrollTop = top + node.scrollHeight - height;
        }, 50);
      },
      error: () => {
        this.loadingOlder.set(false);
        this.loanError.set('No se pudieron cargar los mensajes anteriores.');
      }
    });
  }

  private displayLoanMessage(message: LoanChatMessage, loan: LoanConversation): ChatMessage {
    return {
      _id: message._id, usuarioId: message.senderId, rolUsuario: 'user',
      nombreUsuario: message.senderId === this.myId() ? this.authService.currentUser()?.nombre ?? '' : loan.peerName,
      reply: message.reply, location: message.location, read: message.read, filename: message.filename,
      mensaje: message.text, createdAt: message.createdAt, sala: this.loanRoom(loan.id),
      tipoContenido: message.tipoContenido ?? 'texto', mediaUrl: this.mediaUrls.get(message._id),
      hasAttachment: !!message.tipoContenido && message.tipoContenido !== 'texto'
    };
  }

  writeLoan(): void {
    const loan = this.activeLoan();
    if (loan && this.newMessage.trim()) this.chatService.loanTyping(loan.id);
  }

  loadAttachment(message: ChatMessage): void {
    const loan = this.activeLoan();
    const id = message._id;
    const type = message.tipoContenido;
    if (!loan || !id || !type || type === 'texto' || this.loadingMedia.has(id)) return;
    this.loadingMedia.add(id);
    this.mediaRequests.add(this.chatService.getLoanAttachment(loan.id, id).subscribe({
      next: (blob) => {
        this.loadingMedia.delete(id);
        const url = URL.createObjectURL(blob);
        this.mediaUrls.set(id, url);
        this.messages.update(messages => messages.map(item => item._id === id ? { ...item, mediaUrl: url } : item));
        this.searchResults.update(results => results?.map(item => item._id === id ? { ...item, mediaUrl: url } : item) ?? null);
        if (type === 'imagen' || type === 'video') this.openLightbox({ ...message, mediaUrl: url }, type);
      },
      error: () => {
        this.loadingMedia.delete(id);
        this.uploadError.set('No se pudo cargar el archivo adjunto.');
      }
    }));
  }

  private messageUUID(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  }

  searchConversation(): void {
    const loan = this.activeLoan();
    if (!loan) return;
    this.searchRequest?.unsubscribe();
    if (this.searchText.trim().length < 2) {
      this.searchResults.set(null);
      return;
    }
    this.searchRequest = this.chatService.searchLoan(loan.id, this.searchText).subscribe({
      next: ({ data }) => this.searchResults.set(data.map(message => this.displayLoanMessage(message, loan))),
      error: () => this.loanError.set('No se pudo buscar en esta conversación.')
    });
  }

  canArchive(loan: LoanConversation): boolean {
    return ['devuelto', 'rechazado', 'cancelado'].includes(loan.status);
  }

  archive(loan: LoanConversation): void {
    this.subscriptions.add(this.chatService.archiveLoan(loan.id, !loan.archived).subscribe({
      next: () => this.loadLoans(),
      error: () => this.loanError.set('No se pudo actualizar el archivo de conversaciones.')
    }));
  }

  shareLocation(): void {
    const room = this.currentRoom();
    if (!navigator.geolocation) {
      this.uploadError.set('La ubicación no está disponible en este dispositivo.');
      return;
    }
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (room !== this.currentRoom()) return;
      this.location.set({ lat: coords.latitude, lng: coords.longitude });
    }, () => this.uploadError.set('No se pudo obtener la ubicación. Revisa el permiso del navegador.'), { timeout: 10000 });
  }

  locationLink(point: { lat: number; lng: number }): string {
    return 'https://www.openstreetmap.org/?mlat=' + point.lat + '&mlon=' + point.lng + '#map=16/' + point.lat + '/' + point.lng;
  }

  async recordVoice(): Promise<void> {
    if (this.recording()) {
      this.recorder?.stop();
      return;
    }
    const attempt = ++this.voiceAttempt;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (attempt !== this.voiceAttempt) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.recordingStream = stream;
      const recorder = new MediaRecorder(stream);
      this.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach(track => track.stop());
        if (attempt !== this.voiceAttempt) return;
        this.recording.set(false);
        const mime = recorder.mimeType.split(';')[0] || 'audio/webm';
        const blob = new Blob(chunks, { type: mime });
        if (!blob.size || blob.size > 8 * 1024 * 1024) {
          this.uploadError.set('El mensaje de voz debe pesar hasta 8 MB.');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (attempt === this.voiceAttempt) this.pendingMedia.set({
            tipo: 'audio', url: String(reader.result), name: 'Mensaje de voz'
          });
        };
        reader.readAsDataURL(blob);
      };
      recorder.start();
      this.recording.set(true);
    } catch {
      this.recordingStream?.getTracks().forEach(track => track.stop());
      this.uploadError.set('No se pudo acceder al micrófono.');
    }
  }

  private stopVoice(): void {
    ++this.voiceAttempt;
    if (this.recorder?.state === 'recording') this.recorder.stop();
    this.recordingStream?.getTracks().forEach(track => track.stop());
    this.recordingStream = undefined;
    this.recorder = undefined;
    this.recording.set(false);
  }

  private resetLoanRoom(): void {
    this.stopVoice();
    this.searchRequest?.unsubscribe();
    this.searchText = '';
    this.searchResults.set(null);
    this.replyTo.set(null);
    this.location.set(null);
    this.pendingSend = undefined;
    this.historyRequest?.unsubscribe();
    this.olderRequest?.unsubscribe();
    this.mediaRequests.unsubscribe();
    this.mediaRequests = new Subscription();
    for (const url of this.mediaUrls.values()) URL.revokeObjectURL(url);
    this.mediaUrls.clear();
    this.loadingMedia.clear();
    clearTimeout(this.typingTimer);
    this.loanTyping.set(false);
    this.loanError.set('');
    this.hasOlder.set(false);
    this.loadingOlder.set(false);
    this.closeLightbox();
  }

  // Lightbox / Pantalla Grande
  openLightbox(msg: ChatMessage, tipo: 'imagen' | 'video'): void {
    if (!msg.mediaUrl) return;
    this.activeLightbox.set({
      tipo,
      url: msg.mediaUrl,
      caption: msg.mensaje,
      author: msg.nombreUsuario,
      time: msg.createdAt
    });
  }

  closeLightbox(): void {
    this.activeLightbox.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.activeLightbox()) {
      this.closeLightbox();
    }
  }

  isMyMessage(msg: ChatMessage): boolean {
    const user = this.authService.currentUser();
    if (!user) return false;
    const myId = user.id || (user as any)._id;
    const msgUserId = typeof msg.usuarioId === 'object' ? msg.usuarioId._id : msg.usuarioId;
    return myId === msgUserId;
  }

  private scrollToBottom(): void {
    setTimeout(() => {
      if (this.messagesScrollContainer) {
        const el = this.messagesScrollContainer.nativeElement;
        el.scrollTop = el.scrollHeight;
      }
    }, 50);
  }

  ngOnDestroy(): void {
    this.resetLoanRoom();
    this.loanListRequest?.unsubscribe();
    this.loanSendRequest?.unsubscribe();
    this.neighborsRequest?.unsubscribe();
    this.subscriptions.unsubscribe();
  }
}
