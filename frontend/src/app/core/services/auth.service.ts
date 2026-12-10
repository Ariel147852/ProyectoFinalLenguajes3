import { API_BASE_URL } from '../api-endpoints';
import { Injectable, signal, computed } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, catchError, map, of, tap, timeout } from 'rxjs';
import { ApiResponse } from '../models/api.model';
import { User, AuthResponse, DatosFinancieros, Profile, ProfileChanges } from '../models/user.model';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly API_URL = `${API_BASE_URL}/auth`;

  // Reactividad moderna con Angular Signals
  currentUser = signal<User | null>(null);
  isAuthenticated = computed(() => this.currentUser() !== null);
  isAdmin = computed(() => this.currentUser()?.rol === 'admin');

  constructor(private http: HttpClient) {}

  sendVerificationCode(email: string, requestToken: string): Observable<ApiResponse<{ email: string; expiresInMinutes: number; resendAfterSeconds: number }>> {
    return this.http.post<ApiResponse<{ email: string; expiresInMinutes: number; resendAfterSeconds: number }>>(
      `${this.API_URL}/send-verification-code`,
      { email, requestToken }
    ).pipe(timeout({ first: 8000 }));
  }

  verificationDeliveryStatus(email: string, requestToken: string): Observable<ApiResponse<{
    email: string;
    status: 'pending' | 'sent' | 'failed';
    expiresAt: string;
    resendAfterSeconds: number;
    message?: string;
  }>> {
    return this.http.post<ApiResponse<{
      email: string;
      status: 'pending' | 'sent' | 'failed';
      expiresAt: string;
      resendAfterSeconds: number;
      message?: string;
    }>>(`${this.API_URL}/verification-status`, { email, requestToken }).pipe(timeout({ first: 6000 }));
  }

  verifyCode(email: string, code: string): Observable<ApiResponse<{ email: string; verified: boolean; verificationToken: string }>> {
    return this.http.post<ApiResponse<{ email: string; verified: boolean; verificationToken: string }>>(
      `${this.API_URL}/verify-code`,
      { email, code }
    ).pipe(timeout({ first: 8000 }));
  }

  register(payload: {
    nombre: string;
    email: string;
    password: string;
    telefono: string;
    direccionZona?: string;
    cedula: string;
    cedulaFrontalUrl: string;
    cedulaPosteriorUrl: string;
    verificationToken?: string;
  }): Observable<ApiResponse<AuthResponse>> {
    return this.http.post<ApiResponse<AuthResponse>>(`${this.API_URL}/register`, payload).pipe(
      timeout({ first: 30000 }),
      tap(res => {
        if (res.success && res.data) {
          this.setSession(res.data.token, res.data.user);
        }
      })
    );
  }

  login(credentials: { email: string; password: string }): Observable<ApiResponse<AuthResponse>> {
    return this.http.post<ApiResponse<AuthResponse>>(`${this.API_URL}/login`, credentials).pipe(
      timeout({ first: 12000 }),
      tap(({ success, data }) => {
        if (!success || !data?.token || !data.user) throw new Error('Respuesta de sesión incompleta');
        this.setSession(data.token, data.user);
      })
    );
  }

  getProfile(): Observable<ApiResponse<Profile>> {
    return this.http.get<ApiResponse<Profile>>(`${this.API_URL}/profile`);
  }

  refreshProfile(): Observable<ApiResponse<Profile>> {
    const token = this.getToken();
    return this.getProfile().pipe(tap(({ data }) => {
      const user = this.currentUser();
      if (!token || token !== this.getToken() || !user || user.id !== data?.id) return;
      const { nombre, email, telefono, direccionZona } = data;
      if (nombre === user.nombre && email === user.email &&
          telefono === user.telefono && direccionZona === user.direccionZona) return;
      this.setSession(token, { ...user, nombre, email, telefono, direccionZona });
    }));
  }

  updateProfile(changes: ProfileChanges): Observable<ApiResponse<Profile>> {
    const sessionToken = this.getToken();
    return this.http.patch<ApiResponse<Profile>>(`${this.API_URL}/profile`, changes).pipe(
      tap(({ success, data }) => {
        const user = this.currentUser();
        if (success && data && user?.id === data.id && sessionToken && this.getToken() === sessionToken) {
          const { nombre, email, telefono, direccionZona } = data;
          this.setSession(sessionToken, { ...user, nombre, email, telefono, direccionZona });
        }
      })
    );
  }

  getDatosFinancieros(): Observable<ApiResponse<DatosFinancieros>> {
    return this.http.get<ApiResponse<DatosFinancieros>>(`${this.API_URL}/datos-financieros`);
  }

  updateDatosFinancieros(payload: DatosFinancieros): Observable<ApiResponse<DatosFinancieros>> {
    const sessionToken = this.getToken();
    return this.http.put<ApiResponse<DatosFinancieros>>(`${this.API_URL}/datos-financieros`, payload).pipe(
      tap(res => {
        if (res.success && res.data) {
          const user = this.currentUser();
          if (user && sessionToken && this.getToken() === sessionToken) {
            const updated = { ...user, datosFinancieros: res.data };
            this.setSession(sessionToken, updated);
          }
        }
      })
    );
  }

  logout(): void {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    this.currentUser.set(null);
  }

  private setSession(token: string, user: User): void {
    const cachedUser = user.datosFinancieros?.qrDeUnaUrl
      ? { ...user, datosFinancieros: { ...user.datosFinancieros, qrDeUnaUrl: undefined } }
      : user;
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(cachedUser));
    this.currentUser.set(user);
  }

  verifySession(): Observable<'valid' | 'invalid' | 'unavailable'> {
    const token = this.getToken();
    if (!token || !this.hasValidToken()) {
      this.logout();
      return of('invalid');
    }

    return this.http.get<ApiResponse<User>>(`${this.API_URL}/session`).pipe(
      timeout({ first: 8000 }),
      map(({ success, data }) => {
        if (token !== this.getToken()) return 'invalid' as const;
        if (!success || !data?.id || !['user', 'admin'].includes(data.rol)) {
          this.logout();
          return 'invalid' as const;
        }
        this.setSession(token, data);
        return 'valid' as const;
      }),
      catchError((error: HttpErrorResponse) => {
        if (token !== this.getToken()) return of('invalid' as const);
        if (error.status === 401 || error.status === 403) {
          this.logout();
          return of('invalid' as const);
        }
        this.currentUser.set(null);
        return of('unavailable' as const);
      })
    );
  }

  private hasValidToken(): boolean {
    try {
      const payload = this.getToken()?.split('.')[1];
      if (!payload) return false;
      const { exp } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
      return typeof exp === 'number' && exp * 1000 > Date.now();
    } catch {
      return false;
    }
  }

  getToken(): string | null {
    return localStorage.getItem('token');
  }
}

