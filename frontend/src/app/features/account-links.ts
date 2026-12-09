import { Component, inject } from '@angular/core';
import { AuthService } from '../core/services/auth.service';
import { ChatService } from '../core/services/chat.service';

@Component({
  template: `<section class="container" style="padding-block:2rem"><h1>Ayuda y soporte</h1>
    <p>El historial, las evidencias y los códigos de confirmación se consultan desde el seguimiento de cada préstamo.</p>
    @if (!auth.isAdmin()) { <button type="button" class="btn btn-primary" (click)="contact()">Contactar al Administrador General</button> }
  </section>`
})
export class HelpComponent {
  protected readonly auth = inject(AuthService);
  private readonly chat = inject(ChatService);

  protected contact(): void {
    const id = this.auth.currentUser()?.id;
    if (id) this.chat.openDirectChat(id, 'Administrador General');
  }
}
