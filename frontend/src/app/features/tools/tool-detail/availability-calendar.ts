import { DatePipe } from '@angular/common';
import { Component, computed, input, output, signal } from '@angular/core';
import { BlockedDateRange } from '../../../core/models/loan.model';

const dateKey = (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map((value, index) => String(value).padStart(index ? 2 : 4, '0')).join('-');

@Component({
  selector: 'app-availability-calendar',
  imports: [DatePipe],
  template: `
    <section aria-label="Calendario de disponibilidad">
      <div class="calendar-heading">
        <button type="button" (click)="changeMonth(-1)" aria-label="Mes anterior" [disabled]="offset() === 0">‹</button>
        <strong>{{ month() | date:'MMMM yyyy' }}</strong>
        <button type="button" (click)="changeMonth(1)" aria-label="Mes siguiente">›</button>
      </div>
      <div class="calendar-grid">
        @for (day of weekdays; track day) { <span class="weekday">{{ day }}</span> }
        @for (entry of days(); track $index) {
          @if (entry) {
            <button type="button" [class]="entry.state" [class.chosen]="entry.chosen"
              [disabled]="!selectable() || entry.key < today() || entry.state !== 'available'"
              [attr.aria-label]="entry.key + ', ' + labels[entry.state]"
              [attr.aria-pressed]="entry.chosen" (click)="choose(entry.key)">{{ entry.day }}</button>
          } @else { <span></span> }
        }
      </div>
      <div class="legend">
        <span class="available">Disponible</span><span class="reserved">Reservada</span><span class="occupied">Ocupada</span>
      </div>
    </section>
  `,
  styles: [`
    .calendar-heading, .legend { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:.35rem; margin:.45rem 0; }
    .calendar-grid { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:.2rem; }
    .weekday { font-size:.7rem; text-align:center; }
    button, .legend span { font:inherit; border:1px solid transparent; border-radius:.35rem; padding:.25rem; }
    button { cursor:pointer; min-width:0; }
    button:disabled { cursor:default; }
    .available { background:var(--eco-light); color:var(--eco-dark); }
    .reserved { background:var(--primary-light); color:var(--primary-active); }
    .occupied { background:var(--danger-light); color:var(--danger); }
    .chosen { border-color:var(--secondary); box-shadow:inset 0 0 0 1px var(--secondary); }
    .legend { font-size:.72rem; justify-content:flex-start; }
  `]
})
export class AvailabilityCalendarComponent {
  readonly ranges = input.required<BlockedDateRange[]>();
  readonly today = input.required<string>();
  readonly start = input('');
  readonly end = input('');
  readonly selectable = input<boolean>(true);
  readonly picked = output<{ start: string; end: string }>();
  protected readonly offset = signal(0);
  protected readonly weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  protected readonly labels = { available: 'Disponible', reserved: 'Reservada', occupied: 'Ocupada' };
  protected readonly month = computed(() => {
    const [year, month] = this.today().split('-').map(Number);
    return new Date(year, month - 1 + this.offset(), 1);
  });
  protected readonly days = computed(() => {
    const first = this.month();
    const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const entries = Array.from({ length: count }, (_, index) => {
      const day = index + 1;
      const key = dateKey(new Date(first.getFullYear(), first.getMonth(), day));
      const range = this.ranges().filter(item => dateKey(new Date(item.inicio)) <= key &&
        (!item.fin || dateKey(new Date(item.fin)) >= key));
      const state = range.some(item => item.estado === 'en_curso') ? 'occupied' as const :
        range.length ? 'reserved' as const : 'available' as const;
      const chosen = !!this.start() && key >= this.start() && key <= (this.end() || this.start());
      return { day, key, state, chosen };
    });
    return [...Array<null>((first.getDay() + 6) % 7).fill(null), ...entries];
  });

  protected changeMonth(amount: number): void { this.offset.update(value => Math.max(0, value + amount)); }

  protected choose(key: string): void {
    if (!this.start() || this.end() || key < this.start()) this.picked.emit({ start: key, end: '' });
    else this.picked.emit({ start: this.start(), end: key });
  }
}
