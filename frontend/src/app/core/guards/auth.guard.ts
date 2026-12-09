import { inject } from '@angular/core';
import { CanActivateChildFn, RedirectCommand, Router } from '@angular/router';
import { map } from 'rxjs';
import { adminGuard } from './admin.guard';
import { AuthService } from '../services/auth.service';

export const authGuard: CanActivateChildFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return auth.verifySession().pipe(map(session => {
    if (session !== 'valid') {
      const login = router.createUrlTree(['/login'], {
        queryParams: {
          returnUrl: state.url,
          ...(session === 'unavailable' ? { sessionUnavailable: '1' } : {})
        }
      });
      return session === 'unavailable'
        ? new RedirectCommand(login, { state: { sessionUnavailable: true } })
        : login;
    }
    if (route.data['userOnly'] && auth.isAdmin()) return router.createUrlTree(['/admin']);
    return route.data['adminOnly'] ? adminGuard(auth, router) : true;
  }));
};

export const guestGuard: CanActivateChildFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (router.currentNavigation()?.extras.state?.['sessionUnavailable']) return true;
  return auth.verifySession().pipe(map(session => session === 'valid'
    ? router.createUrlTree([auth.isAdmin() ? '/admin' : '/'])
    : true));
};
