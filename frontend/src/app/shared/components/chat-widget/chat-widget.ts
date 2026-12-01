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
import { Subscription } from 'rxjs';
import { ChatService, directRoomId } from '../../../core/services/chat.service';
import { AuthService } from '../../../core/services/auth.service';
import { AdminService } from '../../../core/services/admin.service';
import { ChatMessage, ChatContentType } from '../../../core/models/chat.model';
import { User } from '../../../core/models/user.model';

export interface PendingMedia {
  tipo: 'imagen' | 'video';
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
      this.currentRoom.set('comunidad_general');
      this.peerName.set('');
      this.messages.set([]);
      this.neighbors.set([]);
      this.unreadCount.set(0);
      this.unreadByRoom.set({});
      this.newMessage = '';
      this.cancelPendingMedia();
      this.closeLightbox();
      untracked(() => {
        if (id) this.loadHistory('comunidad_general');
        if (isAdmin) this.loadNeighbors();
      });
    });
  }

  ngOnInit(): void {
    // 2. Suscribirse a mensajes entrantes por WebSocket en tiempo real
    const msgSub = this.chatService.message$.subscribe((newMsg: ChatMessage) => {
      // Filtrar mensajes que correspondan a la sala activa actual
      const msgRoom = newMsg.sala || 'comunidad_general';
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
      this.isOpen.set(true);
      this.unreadCount.set(0);
      if (this.authService.isAdmin()) this.loadNeighbors();
      this.onRoomChange(directRoomId(userId), nombre);
      this.cdr.markForCheck();
    });

    this.subscriptions.add(msgSub);
    this.subscriptions.add(connSub);
    this.subscriptions.add(openSub);
    this.subscriptions.add(this.chatService.changes('users').subscribe(() => {
      if (this.authService.isAdmin()) this.loadNeighbors();
      if (this.authService.isAuthenticated()) this.loadHistory();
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
    if (this.peerName()) return this.peerName();
    return 'Chat con administración';
  }

  unreadFor(roomId: string): number {
    return this.unreadByRoom()[roomId] || 0;
  }

  onRoomChange(newRoomId: string, label?: string): void {
    if (newRoomId !== this.currentRoom()) {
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
    this.onRoomChange(directRoomId(id), 'Administración');
  }

  loadHistory(sala: string = this.currentRoom()): void {
    this.historyRequest?.unsubscribe();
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

    if (nextState) {
      this.unreadCount.set(0);
      if (this.authService.isAdmin()) this.loadNeighbors();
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

    if (!isImage && !isVideo) {
      this.uploadError.set('Formato no compatible. Por favor sube una imagen o video.');
      target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      this.pendingMedia.set({
        tipo: isVideo ? 'video' : 'imagen',
        url: result,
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

    if (!text && !media) return;

    if (!this.authService.isAuthenticated() || !this.isConnected()) return;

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
    this.historyRequest?.unsubscribe();
    this.neighborsRequest?.unsubscribe();
    this.subscriptions.unsubscribe();
  }
}
