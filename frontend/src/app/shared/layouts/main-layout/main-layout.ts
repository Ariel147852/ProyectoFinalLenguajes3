import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, catchError, switchMap } from 'rxjs';
import { ChatService } from '../../../core/services/chat.service';
import { Component, inject, signal } from '@angular/core';
import { AuthService } from '../../../core/services/auth.service';
import { RouterOutlet } from '@angular/router';
import { ChatWidgetComponent } from '../../components/chat-widget/chat-widget';
import { SidebarComponent } from '../../components/sidebar/sidebar';

@Component({
  selector: 'app-private-layout',
  imports: [RouterOutlet, SidebarComponent, ChatWidgetComponent],
  templateUrl: './main-layout.html',
  styleUrl: './main-layout.css'
})
export class PrivateLayoutComponent {
  protected readonly auth = inject(AuthService);
  protected readonly sidebarCollapsed = signal(false);

  constructor() {
    inject(ChatService).changes('profile').pipe(
      switchMap(() => this.auth.refreshProfile().pipe(catchError(() => EMPTY))),
      takeUntilDestroyed()
    ).subscribe();
  }
}
