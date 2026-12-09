import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { debounceTime, Subject, Subscription } from 'rxjs';
import { API_BASE_URL } from '../../core/api-endpoints';
import { ApiResponse } from '../../core/models/api.model';
import { User } from '../../core/models/user.model';
import { ChatService } from '../../core/services/chat.service';
import { matchesAdminSearch } from './admin-search';

type Bucket = { _id: string; label?: string; count: number };
interface Analytics {
  metrics: Record<string, number>;
  series: { cadence: Bucket[]; userGrowth: Bucket[]; states: Bucket[]; topTools: Bucket[]; categories: Bucket[]; toolActivity: Bucket[]; loanChatActivity: Bucket[]; communityActivity: Bucket[] };
}
interface Operations {
  toolCount: number;
  tools: { _id: string; nombre: string; categoria: string; activa: boolean; propietarioId?: { nombre: string } }[];
  categories: { slug: string; label: string; active: boolean }[];
  incidents: { _id: string; loanId: string; authorId?: { nombre: string }; toolId?: { nombre: string }; kind: string; detail: string; resolvedAt?: string }[];
  audit: { _id: string; actorId?: { nombre: string }; action: string; subject: string; detail?: string; createdAt: string }[];
}

@Component({
  selector: 'app-admin-operations',
  imports: [CommonModule, FormsModule],
  templateUrl: './admin-operations.html',
  styleUrl: './admin-filters.css',
  styles: [`
    .layout { display:grid; gap:1rem; }
    .card { min-width:0; padding:clamp(1rem, 3vw, 1.5rem); border:1px solid #e2e8f0; border-radius:.875rem; background:#fff; box-shadow:0 4px 15px -2px rgb(15 23 42 / 4%); }
    h2, h3 { margin:0 0 .85rem; }
    .metrics, .charts { display:grid; gap:.8rem; grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr)); }
    .metrics strong { display:block; font-size:1.6rem; }
    .charts { grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr)); }
    .chart { max-height:23rem; overflow:auto; }
    .bar { display:grid; grid-template-columns:minmax(7rem,1fr) minmax(3rem,2fr) 2.5rem; gap:.4rem; align-items:center; font-size:.8rem; margin:.28rem 0; }
    meter { width:100%; accent-color:var(--primary); }
    .filters, .operations { display:flex; gap:.6rem; align-items:flex-end; flex-wrap:wrap; }
    label { display:grid; gap:.35rem; min-width:0; max-width:100%; font-size:.875rem; font-weight:600; color:#475569; }
    input, select { min-width:0; max-width:100%; padding:.55rem .7rem; border:1px solid #cbd5e1; border-radius:.5rem; background:#fff; color:#0f172a; font:inherit; }
    .feedback { margin:0; padding:.75rem 1rem; border-radius:.5rem; background:#f1f5f9; color:#334155; }
    ul { list-style:none; padding:0; }
    li { display:flex; gap:.6rem; align-items:center; justify-content:space-between; flex-wrap:wrap; padding:.5rem 0; border-bottom:1px solid var(--border-subtle); }
    .photos { display:flex; flex-wrap:wrap; gap:1rem; }
    .photos img { max-width:min(100%,22rem); max-height:16rem; object-fit:contain; }
    .scroll { max-height:24rem; overflow:auto; }
  `]
})
export class AdminOperationsComponent {
  readonly users = input<User[]>([]);
  readonly section = input.required<string>();
  private readonly http = inject(HttpClient);
  private readonly chat = inject(ChatService);
  private readonly destroy = inject(DestroyRef);
  private readonly url = API_BASE_URL + '/admin';
  private statsRequest?: Subscription;
  private operationsRequest?: Subscription;
  private identityRequest?: Subscription;
  protected readonly analytics = signal<Analytics | null>(null);
  protected readonly data = signal<Operations | null>(null);
  protected readonly identity = signal<User | null>(null);
  protected readonly feedback = signal('');
  protected readonly busy = signal(false);
  protected readonly toolsLoading = signal(false);
  protected readonly toolsError = signal(false);
  private readonly toolSearchChanges = new Subject<void>();
  protected readonly identitySearch = signal('');
  protected readonly userId = signal('');
  protected readonly categorySearch = signal('');
  protected readonly categoryStatus = signal('');
  protected readonly incidentSearch = signal('');
  protected readonly incidentStatus = signal('');
  protected readonly incidentKind = signal('');
  protected readonly auditSearch = signal('');
  protected readonly auditAction = signal('');

  protected readonly identityAccounts = computed(() =>
    this.users().filter(user =>
      this.accountId(user) === this.userId() || matchesAdminSearch(this.identitySearch(), user.nombre, user.email)
    )
  );

  protected readonly filteredCategories = computed(() =>
    (this.data()?.categories ?? []).filter(category =>
      (!this.categoryStatus() || category.active === (this.categoryStatus() === 'active')) &&
      matchesAdminSearch(this.categorySearch(), category.label, category.slug)
    )
  );

  protected readonly filteredIncidents = computed(() =>
    (this.data()?.incidents ?? []).filter(incident =>
      (!this.incidentKind() || incident.kind === this.incidentKind()) &&
      (!this.incidentStatus() || Boolean(incident.resolvedAt) === (this.incidentStatus() === 'resolved')) &&
      matchesAdminSearch(this.incidentSearch(), incident.toolId?.nombre, incident.authorId?.nombre, incident.detail)
    )
  );

  protected readonly auditActions = computed(() =>
    [...new Set((this.data()?.audit ?? []).map(entry => entry.action))].sort()
  );

  protected readonly filteredAudit = computed(() =>
    (this.data()?.audit ?? []).filter(entry =>
      (!this.auditAction() || entry.action === this.auditAction()) &&
      matchesAdminSearch(this.auditSearch(), entry.actorId?.nombre, entry.action, entry.detail, entry.subject)
    )
  );
  protected readonly charts = computed(() => {
    const data = this.analytics()?.series;
    if (!data) return [];
    const activity = new Map<string, number>();
    for (const entry of [...data.cadence, ...data.userGrowth, ...data.toolActivity, ...data.loanChatActivity, ...data.communityActivity]) activity.set(entry._id, (activity.get(entry._id) ?? 0) + entry.count);
    return [
      { name: 'Préstamos por período', values: data.cadence, date: true },
      { name: 'Crecimiento de usuarios', values: data.userGrowth, date: true },
      { name: 'Actividad general de la plataforma', values: [...activity].sort().map(([_id, count]) => ({ _id, count })), date: true },
      { name: 'Herramientas más solicitadas', values: data.topTools, date: false },
      { name: 'Categorías más solicitadas', values: data.categories, date: false },
      { name: 'Préstamos por estado', values: data.states, date: false }
    ].map(chart => ({ ...chart, max: Math.max(1, ...chart.values.map(item => item.count)) }));
  });
  protected toolQuery = '';
  protected toolCategory = '';
  protected toolStatus = '';
  protected toolPage = 1;
  protected from = '';
  protected to = '';
  protected unit = 'day';
  protected slug = '';
  protected label = '';

  constructor() {
    this.load();
    this.toolSearchChanges.pipe(debounceTime(250), takeUntilDestroyed())
      .subscribe(() => this.loadOperations());
    this.chat.changes('users', 'tools', 'loans', 'loan-progress', 'admin-operations', 'categories')
      .pipe(takeUntilDestroyed()).subscribe(() => this.load());
  }

  load(): void {
    this.loadAnalytics();
    this.loadOperations();
  }

  protected loadOperations(): void {
    this.operationsRequest?.unsubscribe();
    this.toolsLoading.set(true);
    this.toolsError.set(false);
    this.operationsRequest = this.http.get<ApiResponse<Operations>>(this.url + '/operations', {
      params: { page: this.toolPage, tool: this.toolQuery, category: this.toolCategory, status: this.toolStatus }
    })
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: ({ data }) => {
          if (this.toolPage > 1 && (this.toolPage - 1) * 30 >= data.toolCount) {
            this.toolPageChange(Math.max(1, Math.ceil(data.toolCount / 30)));
            return;
          }
          this.data.set(data);
          this.toolsLoading.set(false);
        },
        error: () => {
          this.toolsLoading.set(false);
          this.toolsError.set(true);
        }
      });
  }

  protected toolFiltersChanged(): void {
    this.toolPage = 1;
    this.operationsRequest?.unsubscribe();
    this.toolsLoading.set(true);
    this.toolsError.set(false);
    this.toolSearchChanges.next();
  }

  protected resetToolFilters(): void {
    this.toolQuery = '';
    this.toolCategory = '';
    this.toolStatus = '';
    this.toolFiltersChanged();
  }

  protected toolPageChange(page: number): void {
    this.toolPage = page;
    this.loadOperations();
  }

  protected loadAnalytics(): void {
    const params: Record<string, string> = { unit: this.unit };
    if (this.from) params['from'] = this.from;
    if (this.to) params['to'] = this.to;
    this.statsRequest?.unsubscribe();
    this.statsRequest = this.http.get<ApiResponse<Analytics>>(this.url + '/analytics', { params })
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: ({ data }) => this.analytics.set(data),
        error: error => this.feedback.set(error.error?.message || 'No se pudieron cargar las estadísticas.')
      });
  }

  protected accountId(user: User & { _id?: string }): string {
    return user._id || user.id;
  }

  protected loadIdentity(userId = this.userId()): void {
    this.userId.set(userId);
    this.identityRequest?.unsubscribe();
    this.identity.set(null);
    if (!userId) return;
    this.identityRequest = this.http.get<ApiResponse<User>>(this.url + '/identity/' + userId)
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: ({ data }) => this.identity.set(data),
        error: () => this.feedback.set('No se pudo consultar la identidad.')
      });
  }

  protected verify(value: boolean): void {
    if (this.userId()) this.change('PATCH', '/identity/' + this.userId(), { verified: value }, () => this.loadIdentity());
  }

  protected action(path: string, body: object = {}): void { this.change('PATCH', path, body); }

  protected saveCategory(slug: string, label: string, active: boolean): void {
    this.change('PUT', '/categories/' + encodeURIComponent(slug.trim()), { label: label.trim(), active });
  }

  protected backup(): void {
    this.change('POST', '/backup', {}, data => this.feedback.set('Copia creada: ' + data?.file));
  }

  private change(method: string, path: string, body: object, done?: (data: { file?: string }) => void): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.feedback.set('');
    this.http.request<ApiResponse<{ file?: string }>>(method, this.url + path, { body })
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: ({ data }) => {
          this.busy.set(false);
          this.feedback.set('Operación completada.');
          done?.(data);
          this.load();
        },
        error: error => {
          this.busy.set(false);
          this.feedback.set(error.error?.message || 'No se pudo completar la operación.');
        }
      });
  }

  protected async export(format: 'pdf' | 'xlsx'): Promise<void> {
    const metrics = this.analytics()?.metrics;
    if (!metrics) return;
    try {
      const { downloadAdminReport } = await import('./admin-report');
      await downloadAdminReport(format, Object.entries(metrics), this.charts());
    } catch { this.feedback.set('No se pudo generar el reporte.'); }
  }
}
