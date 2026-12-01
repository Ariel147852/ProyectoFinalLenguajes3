import { Component, DestroyRef, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule, ActivatedRoute, PRIMARY_OUTLET } from '@angular/router';
import { finalize, TimeoutError } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './login.html',
  styleUrls: ['./login.css']
})
export class LoginComponent {
  private readonly destroyRef = inject(DestroyRef);
  readonly errorMessage = signal('');
  readonly isLoading = signal(false);
  readonly passwordVisible = signal(false);

  constructor(
    private authService: AuthService,
    private router: Router,
    private route: ActivatedRoute
  ) {
    if (this.route.snapshot.queryParamMap.has('sessionUnavailable')) {
      this.errorMessage.set('No se pudo comprobar tu sesión. Intenta iniciar sesión de nuevo.');
    }
  }

  onSubmit(enteredEmail: string, password: string): void {
    if (this.isLoading()) return;
    const email = enteredEmail.trim();
    if (!email || !password) {
      this.errorMessage.set('Ingresa tu correo y contraseña.');
      return;
    }

    this.passwordVisible.set(false);
    this.isLoading.set(true);
    this.errorMessage.set('');
    this.authService.login({ email, password }).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => { this.isLoading.set(false); })
    ).subscribe({
      next: ({ data }) => {
        const destination = this.destination(data.user.rol);
        void this.router.navigateByUrl(destination).catch(() => {
          this.errorMessage.set('La sesión se inició, pero no se pudo abrir la página solicitada.');
        });
      },
      error: (error: unknown) => {
        this.errorMessage.set(this.loginError(error));
      }
    });
  }

  private destination(role: 'user' | 'admin'): string {
    const fallback = role === 'admin' ? '/admin' : '/loans';
    const requested = this.route.snapshot.queryParamMap.get('returnUrl');
    if (!requested?.startsWith('/') || requested.startsWith('//') || requested.includes('\\')) return fallback;

    const tree = this.router.parseUrl(requested);
    const page = tree.root.children[PRIMARY_OUTLET]?.segments[0]?.path;
    if (page === 'login' || page === 'register' || (page === 'admin' && role !== 'admin')) return fallback;
    return requested;
  }

  private loginError(error: unknown): string {
    if (error instanceof TimeoutError) return 'Se agotó el tiempo de espera. Intenta iniciar sesión de nuevo.';
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return navigator.onLine
          ? 'No se pudo conectar con el servidor. Comprueba que esté disponible e inténtalo de nuevo.'
          : 'Sin conexión a la red. Restablece la conexión e inténtalo de nuevo.';
      }
      if (error.status === 401) return 'Correo o contraseña incorrectos.';
      if (error.status === 403 && error.error?.message) return error.error.message;
      if (error.status >= 500) return 'El servidor no está disponible en este momento. Intenta de nuevo en unos instantes.';
    }
    return 'No se pudo iniciar sesión. Intenta de nuevo.';
  }
}
