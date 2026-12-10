import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import type { IScannerControls } from '@zxing/browser';
import { API_BASE_URL } from '../../core/api-endpoints';
import { ApiResponse } from '../../core/models/api.model';
import { Loan } from '../../core/models/loan.model';
import { AuthService } from '../../core/services/auth.service';
import { ChatService } from '../../core/services/chat.service';

type Handoff = 'deliver' | 'return';
interface Progress {
  evidence: { _id: string; action: Handoff; authorId?: { nombre: string }; createdAt: string }[];
  reviews: { _id: string; emisorId: string; calificacion: number; comentario: string }[];
  incidents: { _id: string; kind: string; detail: string; resolvedAt?: string }[];
}

@Component({
  selector: 'app-loan-follow-up',
  imports: [CommonModule, FormsModule],
  templateUrl: './loan-follow-up.html',
  styles: [`
    article { margin-block:1rem; padding:clamp(1.25rem,2.5vw,2rem); background:var(--bg-card); border:1px solid var(--border-color); border-radius:1.15rem; box-shadow: 0 20px 45px -10px rgba(15,23,42,0.18); }
    header, .actions { display:flex; flex-wrap:wrap; gap:.75rem; align-items:center; justify-content:space-between; }
    header { padding-bottom: 1rem; border-bottom: 1px solid var(--border-subtle, #f1f5f9); margin-bottom: 1rem; }
    h3 { font-size: 1.05rem; margin-bottom: .65rem; color: #0f172a; }
    section { margin-block:1.15rem; padding: 1rem 1.15rem; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: .85rem; }
    .tool-photo { width:6rem; aspect-ratio:1; object-fit:cover; border-radius:.75rem; border: 1px solid #e2e8f0; margin-bottom: .75rem; box-shadow: var(--shadow-xs); }
    .timeline { border-left:3px solid var(--primary); padding-left:1.5rem; }
    .timeline li { position:relative; padding:.2rem 0 .55rem .25rem; }
    .timeline li::marker { color:var(--primary); }
    .timeline li { margin:.45rem 0; font-size: .92rem; color: #334155; }
    .evidence { display:flex; flex-wrap:wrap; gap:.6rem; }
    video, .photo { display:block; max-width:min(100%,24rem); max-height:25rem; border-radius: .75rem; margin-top: .75rem; box-shadow: var(--shadow-sm); }
    .qr { width:13rem; height:13rem; display:block; padding: .65rem; background: white; border: 1px solid #e2e8f0; border-radius: .85rem; margin: .85rem 0; box-shadow: var(--shadow-sm); }
    form { display:grid; gap:.75rem; max-width:30rem; margin:.75rem 0; }
    label { display:grid; gap:.35rem; font-size: .88rem; font-weight: 600; color: #334155; }
    article { border-color:#dfe7f0; border-radius:1.1rem; box-shadow:0 24px 58px -24px rgba(16,36,61,.3); }
    article > header { background:linear-gradient(110deg,#f2f6fa,#fff); border-radius:.75rem .75rem 0 0; }
    section { background:#f7f9fc; border-color:#e3eaf2; }
    .actions .btn { min-height:2.65rem; }
    @media(max-width:600px) { article { padding:1rem; } section { padding:.85rem; } .actions { align-items:stretch; } .actions .btn { flex:1 1 100%; } }
  `]
})
export class LoanFollowUpComponent {
  readonly loan = input.required<Loan>();
  readonly today = input.required<number>();
  readonly closed = output<void>();
  readonly updated = output<void>();
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  protected readonly chat = inject(ChatService);
  private readonly destroy = inject(DestroyRef);
  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('camera');
  private request?: Subscription;
  private scanner?: IScannerControls;
  private scanAttempt = 0;
  protected readonly scanning = signal(false);
  protected readonly details = signal<Progress | null>(null);
  protected readonly error = signal('');
  protected readonly successMessage = signal('');
  protected readonly showReturnForm = signal(false);
  protected readonly busy = signal(false);
  protected readonly qr = signal<{ code: string; url: string; expiresAt: string; action: Handoff } | null>(null);
  protected readonly photo = signal('');
  protected readonly hasReviewed = computed(() => this.details()?.reviews.some(item => item.emisorId === this.me()) ?? false);
  protected readonly me = computed(() => {
    const u = this.auth.currentUser();
    return u?.id || (u as { _id?: string } | null)?._id;
  });
  protected readonly owner = computed(() => {
    const user = this.loan().propietarioId;
    return this.me() === (typeof user === 'string' ? user : (user as { _id?: string })?._id || user?.id);
  });
  protected readonly action = computed<Handoff | null>(() =>
    this.loan().estado === 'aprobado' ? 'deliver' : this.loan().estado === 'en_curso' ? 'return' : null);
  protected readonly currentStatus = computed(() => {
    const loan = this.loan();
    if (loan.estado === 'en_curso' && new Date(loan.fechaFin).toDateString() === new Date(this.today()).toDateString()) return 'Devolución pendiente';
    if (loan.estado === 'en_curso' && new Date(loan.fechaFin).getTime() < this.today()) return 'Atrasado';
    if (loan.estado === 'aprobado' && loan.estadoPago === 'validado') return 'Reservado';
    return this.labels[loan.estado];
  });
  protected readonly labels: Record<Loan['estado'], string> = {
    pendiente: 'Pendiente de aprobación', aprobado: 'Solicitud aceptada', en_curso: 'Herramienta entregada',
    devuelto: 'Herramienta devuelta · Préstamo finalizado', rechazado: 'Rechazado', cancelado: 'Cancelado'
  };
  protected readonly timeline = computed(() => {
    const loan = this.loan();
    const saved = loan.timeline ?? [];
    const items: Array<{ state: Loan['estado']; at: string }> = [...saved];
    if (!items.some(event => event.state === 'pendiente')) items.unshift({ state: 'pendiente', at: loan.createdAt });
    if (loan.fechaEntregaReal && !items.some(event => event.state === 'en_curso')) items.push({ state: 'en_curso', at: loan.fechaEntregaReal });
    if (loan.fechaDevolucionReal && !items.some(event => event.state === 'devuelto')) items.push({ state: 'devuelto', at: loan.fechaDevolucionReal });
    if (!items.some(event => event.state === loan.estado)) items.push({ state: loan.estado, at: loan.updatedAt });
    return items.sort((a, b) => a.at.localeCompare(b.at));
  });
  protected manual = '';
  protected rating = 5;
  protected comment = '';
  protected incidentKind = 'damage';
  protected incidentDetail = '';

  constructor() {
    effect(() => {
      const loan = this.loan();
      if (this.qr()?.action !== this.action()) this.qr.set(null);
      this.load(loan._id);
    });
    this.chat.changes('loan-progress').pipe(takeUntilDestroyed()).subscribe(() => this.load(this.loan()._id));
    this.destroy.onDestroy(() => {
      this.stopCamera();
      const photo = this.photo();
      if (photo) URL.revokeObjectURL(photo);
    });
  }

  private url(id = this.loan()._id): string { return API_BASE_URL + '/loans/' + id + '/progress'; }

  private load(id: string): void {
    this.request?.unsubscribe();
    this.request = this.http.get<ApiResponse<Progress>>(this.url(id)).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: ({ data }) => this.details.set(data),
      error: () => this.error.set('No se pudo cargar el seguimiento.')
    });
  }

  protected async generate(action: Handoff): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.qr.set(null);
    this.error.set('');
    this.http.post<ApiResponse<{ code: string; expiresAt: string }>>(this.url() + '/code/' + action, {})
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: async ({ data }) => {
          try {
            const { toDataURL } = await import('qrcode');
            const url = await toDataURL(this.qrPayload(action, data.code));
            this.qr.set({ ...data, url, action });
          } catch {
            this.qr.set({ ...data, url: '', action });
            this.error.set('El código manual está disponible.');
          } finally { this.busy.set(false); }
        },
        error: error => this.fail(error)
      });
  }

  private qrPayload(action: Handoff, code: string): string {
    return 'toollibrary:' + this.loan()._id + ':' + action + ':' + code;
  }

  protected async startCamera(action: Handoff): Promise<void> {
    this.stopCamera();
    const attempt = ++this.scanAttempt;
    this.scanning.set(true);
    this.error.set('');
    try {
      const { BrowserQRCodeReader } = await import('@zxing/browser');
      const video = this.video()?.nativeElement;
      if (!video || attempt !== this.scanAttempt) return;
      const controls = await new BrowserQRCodeReader().decodeFromVideoDevice(undefined, video, (result, _error, controls) => {
        if (!result || attempt !== this.scanAttempt) return;
        const payload = result.getText();
        const prefix = this.qrPayload(action, '');
        if (!payload.startsWith(prefix)) {
          this.error.set('El QR no corresponde a este préstamo y acción.');
          return;
        }
        controls.stop();
        this.stopCamera();
        this.manual = payload.slice(prefix.length);
        this.confirm(action);
      });
      if (attempt !== this.scanAttempt) controls.stop();
      else this.scanner = controls;
    } catch {
      if (attempt === this.scanAttempt) {
        this.stopCamera();
        this.error.set('No se pudo usar la cámara. Introduce el código manual.');
      }
    }
  }

  protected stopCamera(): void {
    ++this.scanAttempt;
    this.scanner?.stop();
    this.scanner = undefined;
    this.scanning.set(false);
  }

  protected confirm(action: Handoff): void {
    if (this.busy() || !this.manual.trim()) return;
    this.send('/confirm/' + action, { code: this.manual.trim() }, () => {
      this.manual = '';
      this.stopCamera();
      this.showReturnForm.set(false);
      this.successMessage.set(
        action === 'deliver'
          ? '✓ ¡Entrega confirmada! La herramienta ya figura en tu poder.'
          : '✓ ¡Devolución confirmada! El préstamo ha finalizado correctamente.'
      );
    });
  }

  protected deliver(): void {
    this.send('/deliver', {}, () => {
      this.successMessage.set('✓ ¡Entrega registrada! El préstamo está ahora en curso.');
    });
  }

  protected requestReturn(): void {
    this.send('/return-request', {}, () => {
      this.successMessage.set('✓ Devolución marcada. Esperando que el propietario confirme la recepción.');
    });
  }

  protected receiveReturn(): void {
    this.send('/return-receive', {}, () => {
      this.successMessage.set('✓ ¡Devolución recibida! El préstamo ha finalizado correctamente.');
    });
  }

  protected upload(event: Event, action: Handoff): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.busy()) return;
    if (file.size > 5 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      this.error.set('Selecciona una imagen JPG, PNG o WebP de hasta 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => this.send('/evidence', { action, photo: reader.result });
    reader.onerror = () => this.error.set('No se pudo leer la fotografía.');
    reader.readAsDataURL(file);
  }

  protected showPhoto(id: string): void {
    this.http.get(this.url() + '/evidence/' + id, { responseType: 'blob' }).pipe(takeUntilDestroyed(this.destroy))
      .subscribe({ next: data => {
        this.closePhoto();
        this.photo.set(URL.createObjectURL(data));
      }, error: () => this.error.set('No se pudo abrir la fotografía.') });
  }

  protected closePhoto(): void {
    if (this.photo()) URL.revokeObjectURL(this.photo());
    this.photo.set('');
  }

  protected review(): void {
    this.send('/review', { rating: this.rating, comment: this.comment }, () => this.comment = '');
  }

  protected report(): void {
    this.send('/incident', { kind: this.incidentKind, detail: this.incidentDetail }, () => this.incidentDetail = '');
  }

  protected respond(accion: 'aprobar' | 'rechazar'): void {
    this.updateLoan('/respond', { accion });
  }

  protected cancel(): void { this.updateLoan('/cancel', {}); }

  private updateLoan(path: string, payload: object): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.http.patch(API_BASE_URL + '/loans/' + this.loan()._id + path, payload)
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: () => {
          this.busy.set(false);
          this.updated.emit();
        },
        error: error => this.fail(error)
      });
  }

  private send(path: string, payload: object, complete?: () => void): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.http.post(this.url() + path, payload).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.busy.set(false);
        this.error.set('');
        complete?.();
        this.load(this.loan()._id);
        this.updated.emit();
      },
      error: error => this.fail(error)
    });
  }

  private fail(error: { error?: { message?: string } }): void {
    this.busy.set(false);
    this.error.set(error.error?.message || 'No se pudo completar la operación.');
  }
}
