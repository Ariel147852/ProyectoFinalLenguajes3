import { Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

export function adminGuard(auth: AuthService, router: Router) {
  return auth.isAdmin() || router.createUrlTree(['/']);
}
