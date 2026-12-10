import { DatePipe } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { AccountNotification, NotificationService } from '../core/services/notification.service';
import { ChatService } from '../core/services/chat.service';

@Component({
  imports: [DatePipe],
  template: `
    <section class="container">
      <h1>Notificaciones</h1>
      <p>{{ notifications.unread() }} sin leer</p>
      <button class="btn btn-outline" type="button" [disabled]="!notifications.unread()" (click)="markAll()">Marcar todas como leídas</button>
      @if (error()) { <p role="alert">{{ error() }}</p> }
      <ul>
        @for (item of items(); track item._id) {
          <li>
            <button class="item" type="button" (click)="open(item)" [class.unread]="!item.readAt">
              {{ item.text }}
              <small>{{ item.createdAt | date:'dd/MM/yyyy HH:mm' }}</small>
            </button>
            @if (!item.readAt) { <button type="button" class="btn btn-sm btn-outline" (click)="mark(item)">Marcar como leída</button> }
          </li>
        } @empty { <li>No hay notificaciones.</li> }
      </ul>
      @if (more()) { <button class="btn btn-outline" type="button" (click)="load(true)">Ver anteriores</button> }
    </section>
  `,
  styles: [`
    section { padding-block: clamp(1.25rem, 3vw, 2.5rem); }
    section > h1 { color: var(--primary); }
    section > p { color: var(--text-muted); }
    li { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:.75rem; padding:.4rem; border:1px solid #e7edf4; border-radius:.9rem; background:#fff; }
    ul { list-style: none; padding: 0; display: grid; gap: .65rem; margin-block: 1.25rem; }
    .item { display: grid; text-align: left; gap:.4rem; min-width:0; width:100%; min-height:4rem; padding:.85rem 1rem; border:1px solid transparent; border-radius:.7rem; background:#f8fafc; color:var(--text-main); font:inherit; cursor:pointer; transition:background var(--transition-ui),border-color var(--transition-ui); }
    .item:hover { background:#f1f5f9; border-color:#dbe5ef; }
    .item small { color:var(--text-muted); font-size:.78rem; }
    .unread { border-left:.25rem solid var(--primary); background:var(--primary-subtle); }
    @media (max-width:600px) { li { grid-template-columns:minmax(0,1fr); } li > .btn { justify-self:start; } }
  `]
})
export class NotificationsComponent {
  protected readonly notifications = inject(NotificationService);
  private readonly chat = inject(ChatService);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  protected readonly items = signal<AccountNotification[]>([]);
  protected readonly more = signal(false);
  protected readonly error = signal('');
  private request?: Subscription;

  constructor() {
    this.chat.changes('notifications').pipe(takeUntilDestroyed()).subscribe(() => this.load());
    this.load();
  }

  protected load(older = false): void {
    const cursor = older ? this.items().at(-1)?._id : undefined;
    this.request?.unsubscribe();
    this.request = this.notifications.list(cursor).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: ({ data }) => {
        this.error.set('');
        const byId = new Map([...this.items(), ...data.items].map(item => [item._id, item]));
        const now = new Date().toISOString();
        const merged = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b._id.localeCompare(a._id));
        this.items.set(data.unread ? merged : merged.map(item => ({ ...item, readAt: item.readAt ?? now })));
        if (older || merged.length <= 50) this.more.set(data.hasMore);
        this.notifications.unread.set(data.unread);
      },
      error: () => this.error.set('No se pudieron cargar las notificaciones.')
    });
  }

  protected markAll(): void {
    this.notifications.read().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        const readAt = new Date().toISOString();
        this.items.update(items => items.map(item => ({ ...item, readAt: item.readAt ?? readAt })));
        this.load();
      },
      error: () => this.error.set('No se pudieron marcar las notificaciones.')
    });
  }

  protected mark(item: AccountNotification, navigate = false): void {
    this.notifications.read(item._id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.items.update(items => items.map(entry => entry._id === item._id
          ? { ...entry, readAt: new Date().toISOString() } : entry));
        if (navigate) this.goTo(item);
      },
      error: () => this.error.set('No se pudo marcar la notificación.')
    });
  }

  protected open(item: AccountNotification): void {
    if (item.readAt) this.goTo(item);
    else this.mark(item, true);
  }

  private goTo(item: AccountNotification): void {
    if (item.targetUserId) {
      this.chat.openDirectChat(item.targetUserId, item.targetName || 'Administrador General');
      return;
    }
    if (!item.loanId) return;
    const id = item.loanId;
    void this.router.navigate(['/loans'], { queryParams: { loan: id } }).then(() => {
      if (item.kind === 'message') this.chat.openLoan(id);
    });
  }
}
