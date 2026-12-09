import { HttpClient } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Subject, catchError, merge, switchMap } from 'rxjs';
import { API_BASE_URL } from '../api-endpoints';
import { ApiResponse } from '../models/api.model';
import { ChatService } from './chat.service';
import { AuthService } from './auth.service';

export interface AccountNotification {
  _id: string;
  loanId?: string;
  targetUserId?: string;
  targetName?: string;
  kind: 'loan' | 'message' | 'reminder';
  text: string;
  createdAt: string;
  readAt?: string;
}

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly http = inject(HttpClient);
  private readonly url = API_BASE_URL + '/notifications';
  readonly unread = signal(0);

  constructor() {
    const auth = inject(AuthService);
    const refresh = new Subject<void>();
    merge(refresh, inject(ChatService).changes('notifications')).pipe(
      switchMap(() => auth.isAuthenticated() ? this.http.get<ApiResponse<number>>(this.url + '/unread')
        .pipe(catchError(() => EMPTY)) : EMPTY),
      takeUntilDestroyed()
    ).subscribe(({ data }) => this.unread.set(data));
    const accountId = computed(() => auth.currentUser()?.id);
    effect(() => {
      accountId();
      this.unread.set(0);
      refresh.next();
    });
  }

  list(before?: string) {
    return this.http.get<ApiResponse<{ items: AccountNotification[]; unread: number; hasMore: boolean }>>(this.url, {
      params: before ? { before } : {}
    });
  }

  read(id?: string) {
    return this.http.patch(this.url + '/read', id ? { id } : {});
  }
}
