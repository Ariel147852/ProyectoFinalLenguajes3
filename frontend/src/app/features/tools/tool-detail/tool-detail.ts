import { AvailabilityCalendarComponent } from './availability-calendar';
import { ChatService } from '../../../core/services/chat.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DestroyRef } from '@angular/core';
import { Component, OnInit, signal, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { ToolService } from '../../../core/services/tool.service';
import { LoanService } from '../../../core/services/loan.service';
import { AuthService } from '../../../core/services/auth.service';
import { Tool } from '../../../core/models/tool.model';
import { BlockedDateRange } from '../../../core/models/loan.model';

@Component({
  selector: 'app-tool-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, AvailabilityCalendarComponent],
  templateUrl: './tool-detail.html',
  styleUrls: ['./tool-detail.css']
})
export class ToolDetailComponent implements OnInit {
  tool = signal<Tool | null>(null);
  blockedRanges = signal<BlockedDateRange[]>([]);
  isLoading = signal<boolean>(true);
  showReport = signal(false);
  reportStatus = signal('');
  reportText = '';
  isReportSending = signal(false);
  isSubmitting = signal<boolean>(false);

  // Formulario de reserva
  fechaInicio = '';
  fechaFin = '';
  notasSolicitante = '';
  todayStr = '';

  // Cálculos dinámicos
  calculatedDays = signal<number | null>(null);
  durationWarning = signal<string>('');

  feedbackMessage = signal<string>('');
  feedbackType = signal<'success' | 'error'>('success');

  constructor(
    private destroyRef: DestroyRef,
    private chatService: ChatService,
    private route: ActivatedRoute,
    private router: Router,
    private toolService: ToolService,
    private loanService: LoanService,
    public authService: AuthService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    this.todayStr = `${year}-${month}-${day}`;

    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      this.loadToolDetails(id);
      this.loadAvailability(id);
      this.chatService.changes('tools', 'user-names').pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => this.loadToolDetails(id));
      this.chatService.changes('availability').pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => this.loadAvailability(id));
    }
  }

  loadToolDetails(id: string): void {
    this.toolService.getToolById(id).subscribe({
      next: (res) => {
        this.isLoading.set(false);
        if (res.success) {
          this.tool.set(res.data);
        }
        this.cdr.markForCheck();
      },
      error: () => {
        this.tool.set(null);
        this.isLoading.set(false);
        this.cdr.markForCheck();
      }
    });
  }

  loadAvailability(id: string): void {
    this.toolService.getToolAvailability(id).subscribe({
      next: (res) => {
        if (res.success && res.data) {
          this.blockedRanges.set(res.data.fechasOcupadas);
          this.onDatesChanged();
        }
        this.cdr.markForCheck();
      }
    });
  }

  reportTool(): void {
    const tool = this.tool();
    if (!tool || !this.reportText.trim() || this.isReportSending()) return;
    this.isReportSending.set(true);
    this.toolService.reportTool(tool._id, this.reportText.trim()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.reportText = '';
        this.isReportSending.set(false);
        this.showReport.set(false);
        this.reportStatus.set('Reporte enviado a administración.');
      },
      error: error => {
        this.isReportSending.set(false);
        this.reportStatus.set(error.error?.message || 'No se pudo enviar el reporte.');
      }
    });
  }

  chooseDates(range: { start: string; end: string }): void {
    this.fechaInicio = range.start;
    this.fechaFin = range.end;
    this.onDatesChanged();
  }

  onDatesChanged(): void {
    if (!this.fechaInicio || !this.fechaFin) {
      this.calculatedDays.set(null);
      this.durationWarning.set('');
      return;
    }

    const localDate = (value: string) => {
      const date = new Date(value);
      return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((part, i) => String(part).padStart(i ? 2 : 4, '0')).join('-');
    };
    if (this.blockedRanges().some(item => localDate(item.inicio) <= this.fechaFin &&
        (!item.fin || localDate(item.fin) >= this.fechaInicio))) {
      this.calculatedDays.set(null);
      this.durationWarning.set('El rango incluye fechas reservadas u ocupadas.');
      return;
    }
    const [sy, sm, sd] = this.fechaInicio.split('-').map(Number);
    const [ey, em, ed] = this.fechaFin.split('-').map(Number);
    const start = new Date(sy, sm - 1, sd);
    const end = new Date(ey, em - 1, ed);

    if (end < start) {
      this.calculatedDays.set(null);
      this.durationWarning.set('La fecha de devolución no puede ser anterior a la de inicio');
      return;
    }

    const diffMs = end.getTime() - start.getTime();
    const days = Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1;
    this.calculatedDays.set(days);

    const maxAllowed = this.tool()?.maxDiasPrestamo || 30;
    if (days > maxAllowed) {
      this.durationWarning.set(` Seleccionaste ${days} días, pero el límite de este equipo es de ${maxAllowed} días.`);
    } else {
      this.durationWarning.set('');
    }
  }

  onSubmitReservation(): void {
    if (!this.authService.isAuthenticated()) {
      this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
      return;
    }

    if (!this.fechaInicio || !this.fechaFin) {
      this.setFeedback('Por favor seleccione la fecha de inicio y de fin', 'error');
      return;
    }

    if (new Date(this.fechaFin) < new Date(this.fechaInicio)) {
      this.setFeedback('La fecha de fin no puede ser anterior a la de inicio', 'error');
      return;
    }

    if (this.durationWarning()) {
      this.setFeedback(this.durationWarning(), 'error');
      return;
    }

    this.isSubmitting.set(true);
    this.feedbackMessage.set('');

    this.loanService
      .requestLoan({
        herramientaId: this.tool()!._id,
        fechaInicio: this.fechaInicio,
        fechaFin: this.fechaFin,
        notasSolicitante: this.notasSolicitante
      })
      .subscribe({
        next: (res) => {
          this.isSubmitting.set(false);
          if (res.success) {
            this.setFeedback('¡Solicitud de préstamo enviada exitosamente!', 'success');
            setTimeout(() => {
              this.router.navigate(['/loans']);
            }, 1800);
          }
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.isSubmitting.set(false);
          const msg = err.error?.message || 'Error al solicitar el préstamo';
          this.setFeedback(msg, 'error');
          this.cdr.markForCheck();
        }
      });
  }

  private setFeedback(msg: string, type: 'success' | 'error'): void {
    this.feedbackMessage.set(msg);
    this.feedbackType.set(type);
  }
}
