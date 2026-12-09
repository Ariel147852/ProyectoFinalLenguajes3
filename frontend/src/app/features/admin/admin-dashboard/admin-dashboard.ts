import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DestroyRef } from '@angular/core';
import { Component, OnInit, computed, signal, ChangeDetectorRef, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { AdminService, AdminStats } from '../../../core/services/admin.service';
import { PaymentService } from '../../../core/services/payment.service';
import { AdminOperationsComponent } from '../admin-operations';
import { ChatService } from '../../../core/services/chat.service';
import { User } from '../../../core/models/user.model';
import { Subscription } from 'rxjs';
import { PaymentReceipt } from '../../../core/models/payment.model';
import { matchesAdminSearch } from '../admin-search';

const ADMIN_TABS = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'usuarios', label: 'Usuarios' },
  { id: 'identidad', label: 'Identidad' },
  { id: 'pagos', label: 'Pagos' },
  { id: 'publicaciones', label: 'Publicaciones' },
  { id: 'categorias', label: 'Categorías' },
  { id: 'incidencias', label: 'Incidencias' },
  { id: 'auditoria', label: 'Auditoría' }
] as const;

@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, AdminOperationsComponent],
  templateUrl: './admin-dashboard.html',
  styleUrls: ['./admin-dashboard.css', '../admin-filters.css']
})
export class AdminDashboardComponent implements OnInit {
  stats = signal<AdminStats | null>(null);
  users = signal<User[]>([]);
  receipts = signal<PaymentReceipt[]>([]);
  isLoading = signal<boolean>(true);
  actionMessage = signal<string>('');
  actionType = signal<'success' | 'error'>('success');

  protected readonly tabs = ADMIN_TABS;
  protected readonly activeTab = signal<(typeof ADMIN_TABS)[number]['id']>('resumen');
  paymentFilter = signal<string>('todos');
  protected readonly userSearch = signal('');
  protected readonly userRole = signal('');
  protected readonly userStatus = signal('');
  protected readonly receiptSearch = signal('');
  protected readonly receiptType = signal('');
  protected readonly receiptsLoading = signal(false);
  protected readonly receiptsError = signal(false);

  protected readonly filteredUsers = computed(() => {
    const search = this.userSearch();
    const role = this.userRole();
    const status = this.userStatus();
    return this.users().filter(user =>
      (!role || user.rol === role) &&
      (!status || Boolean(user.activo) === (status === 'activo')) &&
      matchesAdminSearch(search, user.nombre, user.email, user.direccionZona)
    );
  });

  protected readonly filteredReceipts = computed(() => {
    const search = this.receiptSearch();
    const type = this.receiptType();
    return this.receipts().filter(receipt => {
      const user = typeof receipt.usuarioId === 'object' ? receipt.usuarioId : undefined;
      return (!type || receipt.tipoPago === type) &&
        matchesAdminSearch(search, user?.nombre, user?.email, receipt.bancoOrigen, receipt.numeroComprobante);
    });
  });

  protected resetUserFilters(): void {
    this.userSearch.set('');
    this.userRole.set('');
    this.userStatus.set('');
  }

  protected resetReceiptFilters(): void {
    this.receiptSearch.set('');
    this.receiptType.set('');
    if (this.paymentFilter() !== 'todos' || this.receiptsError()) this.loadReceipts('todos');
  }

  // Modales
  activeReceiptModal = signal<PaymentReceipt | null>(null);
  rejectModalReceipt = signal<PaymentReceipt | null>(null);
  rejectReason = '';

  private adminRequests = new Subscription();
  private receiptsRequest?: Subscription;

  constructor(
    private destroyRef: DestroyRef,
    private adminService: AdminService,
    private paymentService: PaymentService,
    private chatService: ChatService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.loadAdminData();
    this.loadReceipts();
    this.chatService.changes('payments').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.loadReceipts();
      this.loadAdminData(false);
    });
    this.chatService.changes('users', 'tools', 'loans').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadAdminData(false));
  }

  loadAdminData(showLoading = true): void {
    if (showLoading) this.isLoading.set(true);
    this.adminRequests.unsubscribe();
    this.adminRequests = new Subscription();

    this.adminRequests.add(this.adminService.getStats().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res) => {
        if (res.success && res.data) {
          this.stats.set(res.data);
        }
      }
    }));

    this.adminRequests.add(this.adminService.getUsers().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res) => {
        this.isLoading.set(false);
        if (res.success && res.data) {
          this.users.set(res.data);
        }
        this.cdr.markForCheck();
      },
      error: (err) => {
        this.isLoading.set(false);
        this.actionMessage.set(err.error?.message || 'Error al cargar usuarios');
        this.actionType.set('error');
        this.cdr.markForCheck();
      }
    }));
  }

  loadReceipts(filter?: string): void {
    const f = filter !== undefined ? filter : this.paymentFilter();
    this.paymentFilter.set(f);

    this.receiptsRequest?.unsubscribe();
    this.receiptsLoading.set(true);
    this.receiptsError.set(false);
    this.receiptsRequest = this.paymentService.getTodosComprobantes(f).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res) => {
        this.receiptsLoading.set(false);
        if (res.success && res.data) {
          this.receipts.set(res.data);
        } else {
          this.receiptsError.set(true);
        }
        this.cdr.markForCheck();
      },
      error: () => {
        this.receiptsLoading.set(false);
        this.receiptsError.set(true);
      }
    });
  }

  personId(user: { id?: string; _id?: string } | string | null | undefined): string {
    if (!user) return '';
    if (typeof user === 'string') return user;
    return user.id || user._id || '';
  }

  onChatWith(userId: string, nombre: string): void {
    if (!userId) return;
    this.chatService.openDirectChat(userId, nombre || 'Usuario');
  }

  onToggleStatus(user: User): void {
    const targetId = user.id || (user as any)._id;
    if (!targetId) return;

    this.adminService.toggleUserStatus(targetId).subscribe({
      next: (res) => {
        if (res.success) {
          this.actionMessage.set(res.message || 'Estado de usuario actualizado');
          this.actionType.set('success');
          // Actualizar lista local
          this.users.update((current) =>
            current.map((u) => {
              const uId = u.id || (u as any)._id;
              if (uId === targetId) {
                return { ...u, activo: res.data?.activo };
              }
              return u;
            })
          );
          this.cdr.markForCheck();
        }
      },
      error: (err) => {
        this.actionMessage.set(err.error?.message || 'Error al cambiar estado');
        this.actionType.set('error');
        this.cdr.markForCheck();
      }
    });
  }

  // Verificación de Comprobantes de Pago
  onApproveReceipt(receipt: PaymentReceipt): void {
    if (!receipt._id) return;

    this.paymentService.verificarComprobante(receipt._id, 'aprobar').subscribe({
      next: (res) => {
        if (res.success) {
          this.actionMessage.set(res.message || 'Comprobante aprobado exitosamente');
          this.actionType.set('success');
          this.loadReceipts();
          this.loadAdminData();
          this.cdr.markForCheck();
        }
      },
      error: (err) => {
        this.actionMessage.set(err.error?.message || 'Error al verificar comprobante');
        this.actionType.set('error');
        this.cdr.markForCheck();
      }
    });
  }

  onOpenRejectModal(receipt: PaymentReceipt): void {
    this.rejectModalReceipt.set(receipt);
    this.rejectReason = 'Comprobante no reflejado en la cuenta bancaria';
  }

  onCloseRejectModal(): void {
    this.rejectModalReceipt.set(null);
    this.rejectReason = '';
  }

  onConfirmReject(): void {
    const r = this.rejectModalReceipt();
    if (!r || !r._id) return;

    this.paymentService.verificarComprobante(r._id, 'rechazar', this.rejectReason).subscribe({
      next: (res) => {
        if (res.success) {
          this.actionMessage.set('Comprobante rechazado correctamente');
          this.actionType.set('success');
          this.onCloseRejectModal();
          this.loadReceipts();
          this.loadAdminData();
        }
      },
      error: (err) => {
        this.actionMessage.set(err.error?.message || 'Error al rechazar comprobante');
        this.actionType.set('error');
      }
    });
  }

  openReceiptModal(receipt: PaymentReceipt): void {
    this.activeReceiptModal.set(receipt);
  }

  closeReceiptModal(): void {
    this.activeReceiptModal.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.activeReceiptModal()) this.closeReceiptModal();
    if (this.rejectModalReceipt()) this.onCloseRejectModal();
  }
}
