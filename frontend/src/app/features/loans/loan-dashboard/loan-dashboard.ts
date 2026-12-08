import { LoanFollowUpComponent } from '../loan-follow-up';
import { ActivatedRoute } from '@angular/router';
import { computed } from '@angular/core';
import { ChatService } from '../../../core/services/chat.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DestroyRef } from '@angular/core';
import { Component, OnInit, OnDestroy, signal, ChangeDetectorRef, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { LoanService } from '../../../core/services/loan.service';
import { Subscription } from 'rxjs';
import { Loan } from '../../../core/models/loan.model';

@Component({
  selector: 'app-loan-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, LoanFollowUpComponent],
  templateUrl: './loan-dashboard.html',
  styleUrls: ['./loan-dashboard.css']
})
export class LoanDashboardComponent implements OnInit, OnDestroy {
  readonly selectedId = signal('');
  private readonly filters = signal({ status: '', tool: '', person: '', from: '', to: '' });
  readonly selectedLoan = computed(() => [...this.borrowedLoans(), ...this.lentLoans()].find(loan => loan._id === this.selectedId()));
  readonly visibleBorrowed = computed(() => this.filterLoans(this.borrowedLoans(), 'propietarioId'));
  readonly visibleLent = computed(() => this.filterLoans(this.lentLoans(), 'solicitanteId'));
  get view(): string { return this.route.snapshot.data['loanView'] || ''; }

  activeTab = signal<'borrowed' | 'lent'>('borrowed');

  borrowedLoans = signal<Loan[]>([]);
  lentLoans = signal<Loan[]>([]);

  isLoading = signal<boolean>(true);
  feedback = signal<string>('');
  feedbackType = signal<'success' | 'error'>('success');

  // Reloj de 15 minutos en tiempo real
  now = signal<number>(Date.now());
  readonly today = computed(() => new Date(this.now()).setHours(0, 0, 0, 0));
  private timerSubscription: any;

  // Modal para que el prestatario pague y suba comprobante
  activePaymentModal = signal<Loan | null>(null);
  metodoPago: 'deuna' | 'transferencia' = 'deuna';
  numeroReferencia = '';
  comprobantePagoUrl = '';
  comprobanteFileName = '';
  isUploadingReceipt = signal<boolean>(false);

  // Modal para ver comprobante en grande (tanto prestatario como prestador)
  activeVoucherModal = signal<{ url: string; title: string; meta?: string } | null>(null);

  private loanRequests = new Subscription();

  constructor(
    private route: ActivatedRoute,
    private destroyRef: DestroyRef,
    private chatService: ChatService,
    private loanService: LoanService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const id = params.get('loan');
      if (id) this.selectedId.set(id);
    });
    this.loadData();
    this.chatService.changes('loans', 'tools', 'user-names').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadData(false));
    // Reloj actualizador cada segundo
    this.timerSubscription = setInterval(() => {
      this.now.set(Date.now());
    }, 1000);
  }

  ngOnDestroy(): void {
    this.loanRequests.unsubscribe();
    if (this.timerSubscription) {
      clearInterval(this.timerSubscription);
    }
  }

  // Control de pestaña inicial resuelta
  private initialTabResolved = false;

  get pendingLentValidationCount(): number {
    return this.lentLoans().filter(
      l => l.estadoPago === 'pendiente_validacion' || (l.estado === 'pendiente' && !!l.comprobantePagoUrl)
    ).length;
  }

  loadData(showLoading = true): void {
    if (showLoading) {
      this.isLoading.set(true);
      this.feedback.set('');
    }
    this.loanRequests.unsubscribe();
    this.loanRequests = new Subscription();

    let borrowedLoaded = false;
    let lentLoaded = false;

    const checkBothDone = () => {
      if (borrowedLoaded && lentLoaded) {
        this.isLoading.set(false);
        // Si el usuario no tiene préstamos como prestatario pero sí tiene solicitudes de sus herramientas, auto-abrir pestaña Prestamista
        if (!this.initialTabResolved) {
          this.initialTabResolved = true;
          if (this.borrowedLoans().length === 0 && this.lentLoans().length > 0) {
            this.activeTab.set('lent');
          }
        }
        this.cdr.markForCheck();
      }
    };

    this.loanRequests.add(this.loanService.getMyBorrowedLoans().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res) => {
        borrowedLoaded = true;
        if (res.success && res.data) {
          this.borrowedLoans.set(res.data);
        }
        checkBothDone();
      },
      error: (err) => {
        borrowedLoaded = true;
        this.feedback.set(err.error?.message || 'Error al cargar los préstamos solicitados');
        this.feedbackType.set('error');
        checkBothDone();
      }
    }));

    this.loanRequests.add(this.loanService.getMyLentLoans().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res) => {
        lentLoaded = true;
        if (res.success && res.data) {
          this.lentLoans.set(res.data);
        }
        checkBothDone();
      },
      error: (err) => {
        lentLoaded = true;
        this.feedback.set(err.error?.message || 'Error al cargar las solicitudes de tus herramientas');
        this.feedbackType.set('error');
        checkBothDone();
      }
    }));
  }

  filter(field: 'status' | 'tool' | 'person' | 'from' | 'to', value: string): void {
    this.filters.update(filters => ({ ...filters, [field]: value }));
  }

  private filterLoans(loans: Loan[], other: 'propietarioId' | 'solicitanteId'): Loan[] {
    const { status, tool, person, from, to } = this.filters();
    return loans.filter(loan => {
      const device = loan.herramientaId;
      const peer = loan[other];
      const closed = ['devuelto', 'cancelado', 'rechazado'].includes(loan.estado);
      if (this.view === 'history' && !closed || this.view === 'reservations' && loan.estado !== 'aprobado') return false;
      const late = loan.estado === 'en_curso' && new Date(loan.fechaFin).getTime() < this.today();
      return (!status || (status === 'late' ? late : loan.estado === status)) &&
        (!tool || (typeof device !== 'string' && device?.nombre.toLowerCase().includes(tool.toLowerCase()))) &&
        (!person || (typeof peer !== 'string' && peer?.nombre.toLowerCase().includes(person.toLowerCase()))) &&
        (!from || loan.fechaFin.slice(0, 10) >= from) && (!to || loan.fechaInicio.slice(0, 10) <= to);
    });
  }

  openConversation(id: string): void {
    this.chatService.openLoan(id);
  }

  switchTab(tab: 'borrowed' | 'lent'): void {
    this.activeTab.set(tab);
  }

  // Cuenta regresiva de 15 minutos
  getTimeRemaining(loan: Loan): { text: string; expired: boolean; percent: number } {
    if (!loan.fechaLimitePago) {
      return { text: '15:00', expired: false, percent: 100 };
    }

    const limit = new Date(loan.fechaLimitePago).getTime();
    const diff = limit - this.now();

    if (diff <= 0) {
      return { text: '00:00 - Expirado', expired: true, percent: 0 };
    }

    const totalDuration = 15 * 60 * 1000;
    const percent = Math.max(0, Math.min(100, (diff / totalDuration) * 100));

    const totalSeconds = Math.floor(diff / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    const formatted = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    return { text: `${formatted} min`, expired: false, percent };
  }

  // Abrir modal de pago para prestatario
  openPaymentModal(loan: Loan): void {
    this.activePaymentModal.set(loan);
    this.metodoPago = 'deuna';
    this.numeroReferencia = '';
    this.comprobantePagoUrl = '';
    this.comprobanteFileName = '';
  }

  closePaymentModal(): void {
    this.activePaymentModal.set(null);
  }

  onReceiptFileSelected(event: Event): void {
    const target = event.target as HTMLInputElement;
    const file = target.files?.[0];
    if (!file) return;

    if (file.size > 8 * 1024 * 1024) {
      this.feedback.set('El comprobante no debe superar los 8 MB');
      this.feedbackType.set('error');
      target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      this.comprobantePagoUrl = reader.result as string;
      this.comprobanteFileName = file.name;
      this.cdr.markForCheck();
    };
    reader.readAsDataURL(file);
  }

  onSubmitReceipt(): void {
    const loan = this.activePaymentModal();
    if (!loan || !this.comprobantePagoUrl) return;

    this.isUploadingReceipt.set(true);

    this.loanService
      .subirComprobantePago(loan._id, {
        comprobantePagoUrl: this.comprobantePagoUrl,
        metodoPago: this.metodoPago,
        numeroReferenciaPago: this.numeroReferencia.trim()
      })
      .subscribe({
        next: (res) => {
          this.isUploadingReceipt.set(false);
          this.closePaymentModal();
          this.feedback.set('¡Comprobante de pago enviado! El prestador validará el pago para confirmar la reserva.');
          this.feedbackType.set('success');
          this.loadData();
        },
        error: (err) => {
          this.isUploadingReceipt.set(false);
          this.feedback.set(err.error?.message || 'Error al subir el comprobante de pago');
          this.feedbackType.set('error');
          this.cdr.markForCheck();
        }
      });
  }

  // Validación de pago por el prestador
  onValidarPago(loanId: string, accion: 'validar' | 'rechazar'): void {
    this.loanService.validarPago(loanId, accion).subscribe({
      next: (res) => {
        if (res.success) {
          this.feedback.set(
            accion === 'validar'
              ? 'Pago validado exitosamente. Préstamo confirmado y aprobado.'
              : 'Pago rechazado. Herramienta liberada.'
          );
          this.feedbackType.set('success');
          this.loadData();
        }
      },
      error: (err) => {
        this.feedback.set(err.error?.message || 'Error al validar el pago');
        this.feedbackType.set('error');
        this.cdr.markForCheck();
      }
    });
  }

  // Ver comprobante en modal
  openVoucherModal(url: string, title: string, meta?: string): void {
    this.activeVoucherModal.set({ url, title, meta });
  }

  closeVoucherModal(): void {
    this.activeVoucherModal.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.activePaymentModal()) this.closePaymentModal();
    if (this.activeVoucherModal()) this.closeVoucherModal();
    if (this.selectedId()) this.selectedId.set('');
  }
}
