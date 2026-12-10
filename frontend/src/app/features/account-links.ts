import { Component, inject } from '@angular/core';
import { AuthService } from '../core/services/auth.service';
import { ChatService } from '../core/services/chat.service';

@Component({
  template: `<section class="container help-page">
    <header><span class="help-mark" aria-hidden="true">?</span><div><p class="eyebrow">Estamos para ayudarte</p><h1>Ayuda y soporte</h1></div></header>
    <p class="help-copy">El historial, las evidencias y los códigos de confirmación se consultan desde el seguimiento de cada préstamo.</p>
    @if (!auth.isAdmin()) { <button type="button" class="btn btn-primary" (click)="contact()">Contactar al Administrador General</button> }
  </section>`,
  styles: [`
    .help-page { max-width:56rem; margin-block:clamp(1.5rem,5vw,4rem); padding:clamp(1.25rem,4vw,2.5rem); border:1px solid #e1e8f0; border-radius:1.1rem; background:radial-gradient(circle at 100% 0%,rgba(244,165,28,.12),transparent 20rem),#fff; box-shadow:var(--shadow-md); }
    header { display:flex; align-items:center; gap:1rem; padding-bottom:1.25rem; border-bottom:1px solid #e9eef4; }
    header h1 { color:var(--primary); }
    .eyebrow { margin:0 0 .2rem; color:var(--text-muted); font-size:.78rem; font-weight:700; letter-spacing:.08em; text-transform:uppercase; }
    .help-mark { display:grid; place-items:center; flex:none; width:3rem; height:3rem; border-radius:.9rem; background:var(--primary-light); color:var(--primary); font-size:1.5rem; font-weight:800; }
    .help-copy { max-width:42rem; margin:1.25rem 0 1.5rem; font-size:1.05rem; line-height:1.75; }
    @media(max-width:390px) { .help-page .btn { width:100%; } }
  `]
})
export class HelpComponent {
  protected readonly auth = inject(AuthService);
  private readonly chat = inject(ChatService);

  protected contact(): void {
    const id = this.auth.currentUser()?.id;
    if (id) this.chat.openDirectChat(id, 'Administrador General');
  }
}
