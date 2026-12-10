import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';

export const jwtInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);
  const router = inject(Router);
  const token = localStorage.getItem('token');

  const publicAuth = /\/auth\/(?:login|register|send-verification-code|verification-status|verify-code)$/.test(req.url);

  let request = req;
  if (token && !publicAuth) {
    request = req.clone({
      setHeaders: {
        Authorization: `Bearer ${token}`
      }
    });
  }

  return next(request).pipe(
    catchError((error: HttpErrorResponse) => {
      // 401: Token inválido, expirado o usuario no encontrado (p. ej. tras seeder)
      if (error.status === 401 && token && !publicAuth && !req.url.endsWith('/auth/session') && authService.getToken() === token) {
        authService.logout();
        router.navigate(['/login']);
      }
      return throwError(() => error);
    })
  );
};

