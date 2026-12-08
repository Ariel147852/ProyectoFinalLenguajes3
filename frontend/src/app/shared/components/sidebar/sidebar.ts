import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { filter } from 'rxjs';
import { NotificationService } from '../../../core/services/notification.service';
import { AuthService } from '../../../core/services/auth.service';

interface SidebarLink {
  label: string;
  path: string;
  icon: string;
  primary?: boolean;
}

const community: SidebarLink[] = [
  { label: 'Inicio', path: '/', icon: 'M3 11 12 3l9 8M5 10v10h5v-6h4v6h5V10' },
  { label: 'Catálogo', path: '/catalog', icon: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z' },
  { label: 'Mapa cercano', path: '/map', icon: 'M20 10c0 5-8 10-8 10S4 15 4 10a8 8 0 1 1 16 0ZM12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z' },
  { label: 'Favoritos', path: '/favorites', icon: 'M12 21 3.5 12.5a5 5 0 0 1 7-7L12 7l1.5-1.5a5 5 0 0 1 7 7Z' }
];

const neighbor: SidebarLink[] = [
  { label: 'Mis herramientas', path: '/my-tools', icon: 'M5 8h14v12H5zM9 8V4h6v4' },
  { label: 'Publicar herramienta', path: '/tools/new', icon: 'M12 5v14M5 12h14', primary: true },
  { label: 'Mis préstamos', path: '/loans', icon: 'M3 8h17m-4-4 4 4-4 4M21 16H4m4-4-4 4 4 4' },
  { label: 'Historial', path: '/loan-history', icon: 'M4 12a8 8 0 1 0 2-5M4 4v5h5m3 0v4l3 2' }
];

const administration: SidebarLink[] = [
  { label: 'Panel de administración', path: '/admin', icon: 'M12 22s7-3 7-10V6l-7-3-7 3v6c0 7 7 10 7 10Zm-3-10 2 2 4-4' }
];

const access: SidebarLink[] = [
  { label: 'Iniciar sesión', path: '/login', icon: 'M13 4h7v16h-7m-9-8h12m-4-4 4 4-4 4' },
  { label: 'Registrarse', path: '/register', icon: 'M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM3 21v-2a5 5 0 0 1 5-5h4m6 0v6m-3-3h6' }
];

@Component({
  selector: 'app-sidebar',
  imports: [NgTemplateOutlet, RouterLink, RouterLinkActive],
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.css'
})
export class SidebarComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly collapsed = input(false);
  readonly collapseChange = output<boolean>();
  protected readonly mobileOpen = signal(false);
  protected readonly unread = inject(NotificationService).unread;
  protected readonly user = this.auth.currentUser;
  protected readonly sections = computed(() => {
    const user = this.user();
    return [
      { label: 'Comunidad', links: community },
      user?.rol === 'admin' ? { label: 'Administración', links: administration }
        : user ? { label: 'Gestión de herramientas', links: neighbor } : { label: 'Cuenta', links: access },
      ...(user ? [{
        label: 'Cuenta',
        links: [
          { label: 'Notificaciones', path: '/notifications', icon: 'M5 18h14l-2-3v-4a5 5 0 0 0-10 0v4Zm5 2a2 2 0 0 0 4 0' },
          { label: 'Mi perfil', path: '/profile', icon: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2' },
          ...(user.rol === 'user' ? [{ label: 'Configuración', path: '/settings', icon: 'M4 7h16M4 12h16M4 17h16M8 5v4m8 1v4m-5 1v4' }] : []),
          { label: 'Ayuda y soporte', path: '/help', icon: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm-3-13a3 3 0 1 1 4 3l-1 2m0 3h.01' }
        ]
      }] : [])
    ];
  });

  constructor() {
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      takeUntilDestroyed()
    ).subscribe(() => this.mobileOpen.set(false));
  }

  protected closeMobile(trigger: HTMLButtonElement): void {
    if (!this.mobileOpen()) return;
    this.mobileOpen.set(false);
    trigger.focus();
  }

  protected logout(): void {
    this.mobileOpen.set(false);
    this.auth.logout();
    void this.router.navigate(['/login']);
  }
}
