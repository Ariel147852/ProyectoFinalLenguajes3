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
    .chart { max-height:24rem; overflow:auto; display:flex; flex-direction:column; gap:.75rem; }
    .chart-head { display:flex; align-items:center; justify-content:space-between; gap:.5rem; flex-wrap:wrap; }
    .chart-head h3 { margin:0; font-size:1.02rem; color:#0f172a; }
    .chart-pill { font-size:.75rem; padding:.2rem .55rem; border-radius:999px; background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; }
    .col-chart { display:flex; align-items:flex-end; gap:.5rem; height:10.5rem; padding-top:.5rem; overflow-x:auto; }
    .col-item { flex:1 1 2.6rem; min-width:2.5rem; display:flex; flex-direction:column; align-items:center; gap:.3rem; background:none; border:none; padding:.25rem; border-radius:.5rem; cursor:pointer; transition:background .15s, transform .15s; }
    .col-item:hover, .col-item.is-active { background:#f1f5f9; transform:translateY(-2px); }
    .col-val { font-size:.75rem; font-weight:700; color:#334155; }
    .col-track { width:100%; max-width:2.1rem; height:6.5rem; background:#f1f5f9; border-radius:.45rem; display:flex; align-items:flex-end; overflow:hidden; }
    .col-fill { width:100%; background:linear-gradient(180deg,#0ea5e9,#2563eb); border-radius:.45rem; transition:height .35s ease; }
    .col-item.is-active .col-fill { background:linear-gradient(180deg,#f59e0b,#d97706); }
    .col-lbl { font-size:.72rem; color:#64748b; }
    .line-chart-wrap { width:100%; }
    .line-svg { width:100%; height:auto; display:block; overflow:visible; }
    .line-pt { cursor:pointer; }
    .line-pt circle { transition:r .15s ease; }
    .hbar-list, .rank-list { display:grid; gap:.45rem; }
    .hbar-row, .rank-row { display:grid; align-items:center; gap:.55rem; width:100%; background:none; border:1px solid transparent; padding:.35rem .45rem; border-radius:.5rem; cursor:pointer; text-align:left; transition:background .15s, border-color .15s; }
    .hbar-row { grid-template-columns:minmax(5.5rem,auto) 1fr auto; }
    .rank-row { grid-template-columns:2.1rem 1fr auto; }
    .hbar-row:hover, .hbar-row.is-active, .rank-row:hover, .rank-row.is-active { background:#f8fafc; border-color:#cbd5e1; }
    .hbar-lbl { font-size:.78rem; color:#475569; }
    .hbar-track, .rank-track { height:.6rem; background:#f1f5f9; border-radius:999px; overflow:hidden; display:block; }
    .hbar-fill { display:block; height:100%; background:linear-gradient(90deg,#6366f1,#06b6d4); border-radius:999px; transition:width .35s ease; }
    .hbar-val { font-size:.78rem; font-weight:700; color:#0f172a; }
    .hbar-val small { font-weight:500; color:#64748b; }
    .rank-pos { display:grid; place-items:center; width:1.85rem; height:1.85rem; border-radius:.5rem; font-size:.75rem; font-weight:700; background:#f1f5f9; color:#475569; }
    .rank-pos.top1 { background:#fef3c7; color:#b45309; }
    .rank-pos.top2 { background:#e2e8f0; color:#334155; }
    .rank-pos.top3 { background:#ffedd5; color:#c2410c; }
    .rank-body { display:grid; gap:.25rem; min-width:0; }
    .rank-title { font-size:.8rem; font-weight:600; color:#1e293b; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .rank-fill { display:block; height:100%; background:linear-gradient(90deg,#f59e0b,#ea580c); border-radius:999px; transition:width .35s ease; }
    .rank-val { font-size:.82rem; font-weight:700; color:#0f172a; }
    .donut-wrap { display:flex; align-items:center; gap:1rem; flex-wrap:wrap; }
    .donut-svg { width:8.2rem; height:8.2rem; flex:0 0 auto; }
    .donut-seg { cursor:pointer; transition:stroke-width .15s ease; }
    .donut-legend { flex:1 1 9rem; display:grid; gap:.35rem; }
    .legend-item { display:flex; align-items:center; gap:.45rem; width:100%; background:none; border:1px solid transparent; padding:.3rem .45rem; border-radius:.45rem; cursor:pointer; font-size:.8rem; text-align:left; transition:background .15s, border-color .15s; }
    .legend-item:hover, .legend-item.is-active { background:#f8fafc; border-color:#cbd5e1; }
    .legend-dot { width:.65rem; height:.65rem; border-radius:50%; flex:0 0 auto; }
    .legend-lbl { flex:1; color:#334155; text-transform:capitalize; }
    .states-wrap { display:grid; gap:.85rem; }
    .stacked-bar { display:flex; height:1.15rem; border-radius:999px; overflow:hidden; background:#f1f5f9; gap:2px; }
    .stacked-seg { border:none; padding:0; cursor:pointer; transition:opacity .15s; min-width:6px; }
    .stacked-seg:hover { opacity:.82; }
    .state-chips { display:grid; grid-template-columns:repeat(auto-fit,minmax(8.5rem,1fr)); gap:.45rem; }
    .state-chip { display:flex; align-items:center; gap:.4rem; padding:.45rem .6rem; border-radius:.6rem; border:1px solid #e2e8f0; background:#f8fafc; cursor:pointer; font-size:.8rem; transition:border-color .15s, background .15s; }
    .state-chip:hover, .state-chip.is-active { background:#fff; border-color:#0ea5e9; }
    .state-dot { width:.6rem; height:.6rem; border-radius:50%; flex:0 0 auto; }
    .state-name { flex:1; text-align:left; text-transform:capitalize; color:#334155; }
    .state-chip small { color:#64748b; }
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
  protected readonly Math = Math;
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
  protected readonly activeChartItem = signal<{ chart: string; label: string; count: number; percent: number } | null>(null);
  protected readonly chartPalette = ['#0ea5e9', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#ec4899', '#14b8a6'];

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
      { name: 'Préstamos por período', type: 'columns' as const, values: data.cadence, date: true },
      { name: 'Crecimiento de usuarios', type: 'line' as const, values: data.userGrowth, date: true },
      { name: 'Actividad general de la plataforma', type: 'bars' as const, values: [...activity].sort().map(([_id, count]) => ({ _id, count })), date: true },
      { name: 'Herramientas más solicitadas', type: 'ranking' as const, values: data.topTools, date: false },
      { name: 'Categorías más solicitadas', type: 'donut' as const, values: data.categories, date: false },
      { name: 'Préstamos por estado', type: 'states' as const, values: data.states, date: false }
    ].map(chart => {
      const total = chart.values.reduce((acc, item) => acc + item.count, 0);
      return { ...chart, max: Math.max(1, ...chart.values.map(item => item.count)), total };
    });
  });

  protected selectChartItem(chart: string, label: string, count: number, total: number): void {
    const percent = total > 0 ? Math.round((count / total) * 100) : 0;
    this.activeChartItem.set({ chart, label, count, percent });
  }

  protected isItemActive(chart: string, label: string): boolean {
    const current = this.activeChartItem();
    return Boolean(current && current.chart === chart && current.label === label);
  }

  protected linePoints(values: Bucket[], max: number): { x: number; y: number; label: string; count: number }[] {
    if (!values.length) return [];
    const w = 280;
    const h = 100;
    const padX = 20;
    const padY = 16;
    const step = values.length > 1 ? w / (values.length - 1) : 0;
    return values.map((item, i) => ({
      x: padX + (values.length === 1 ? w / 2 : i * step),
      y: padY + h - (item.count / Math.max(1, max)) * h,
      label: item._id.slice(0, 10).split('-').reverse().join('/'),
      count: item.count
    }));
  }

  protected linePath(values: Bucket[], max: number): string {
    const pts = this.linePoints(values, max);
    return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  }

  protected areaPath(values: Bucket[], max: number): string {
    const pts = this.linePoints(values, max);
    if (!pts.length) return '';
    const base = 116;
    return `${this.linePath(values, max)} L ${pts[pts.length - 1].x} ${base} L ${pts[0].x} ${base} Z`;
  }

  protected donutSegments(values: Bucket[], total: number): { label: string; count: number; percent: number; color: string; dash: string; offset: number }[] {
    const circumference = 2 * Math.PI * 42;
    let accumulated = 0;
    return values.map((item, i) => {
      const ratio = total > 0 ? item.count / total : 0;
      const len = ratio * circumference;
      const seg = {
        label: item.label || item._id,
        count: item.count,
        percent: Math.round(ratio * 100),
        color: this.chartPalette[i % this.chartPalette.length],
        dash: `${len} ${circumference - len}`,
        offset: -accumulated
      };
      accumulated += len;
      return seg;
    });
  }

  protected stateColor(state: string): string {
    const map: Record<string, string> = {
      aprobado: '#0ea5e9',
      devuelto: '#10b981',
      en_curso: '#f59e0b',
      pendiente: '#64748b',
      rechazado: '#ef4444',
      cancelado: '#94a3b8'
    };
    return map[state] || '#6366f1';
  }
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
