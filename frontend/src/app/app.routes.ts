import { Routes } from '@angular/router';
import { HomeComponent } from './features/home/home';
import { CatalogComponent } from './features/tools/catalog/catalog';
import { ToolDetailComponent } from './features/tools/tool-detail/tool-detail';
import { ToolFormComponent } from './features/tools/tool-form/tool-form';
import { LoginComponent } from './features/auth/login/login';
import { RegisterComponent } from './features/auth/register/register';
import { authGuard, guestGuard } from './core/guards/auth.guard';
import { PrivateLayoutComponent } from './shared/layouts/main-layout/main-layout';
import { PublicLayoutComponent } from './shared/layouts/public-layout/public-layout';

const loanDashboard = () => import('./features/loans/loan-dashboard/loan-dashboard').then(module => module.LoanDashboardComponent);

export const routes: Routes = [
  {
    path: '',
    component: PublicLayoutComponent,
    canMatch: [(_route, segments) => /^(login|register)$/.test(segments[0]?.path ?? '')],
    canActivateChild: [guestGuard],
    children: [
      { path: 'login', component: LoginComponent },
      { path: 'register', component: RegisterComponent }
    ]
  },
  {
    path: '',
    component: PrivateLayoutComponent,
    canActivateChild: [authGuard],
    children: [
      { path: '', component: HomeComponent, pathMatch: 'full' },
      { path: 'catalog', component: CatalogComponent },
      { path: 'my-tools', component: CatalogComponent, data: { ownTools: true, userOnly: true } },
      { path: 'settings', redirectTo: 'profile', pathMatch: 'full' },
      { path: 'help', loadComponent: () => import('./features/account-links').then(module => module.HelpComponent) },
      { path: 'favorites', component: CatalogComponent, data: { favorites: true } },
      { path: 'notifications', loadComponent: () => import('./features/notifications').then(module => module.NotificationsComponent) },
      { path: 'map', loadComponent: () => import('./features/map/map-view/map-view').then(module => module.MapViewComponent) },
      {
        path: 'profile',
        loadComponent: () => import('./features/profile/profile-layout').then(module => module.ProfileLayoutComponent),
        children: [
          { path: '', pathMatch: 'full', loadComponent: () => import('./features/profile/profile').then(module => module.ProfileComponent) },
          { path: 'financial-data', loadComponent: () => import('./features/financial-data/financial-data').then(module => module.FinancialDataComponent) },
          { path: 'subscription', loadComponent: () => import('./features/subscription/subscription').then(module => module.SubscriptionComponent) }
        ]
      },
      { path: 'subscription', redirectTo: 'profile/subscription', pathMatch: 'full' },
      { path: 'financial-data', redirectTo: 'profile/financial-data', pathMatch: 'full' },
      { path: 'tools/new', component: ToolFormComponent },
      { path: 'tools/:id/edit', component: ToolFormComponent, data: { userOnly: true } },
      { path: 'tools/:id', component: ToolDetailComponent },
      { path: 'loans', loadComponent: loanDashboard, data: { userOnly: true } },
      { path: 'admin', loadComponent: () => import('./features/admin/admin-dashboard/admin-dashboard').then(module => module.AdminDashboardComponent), data: { adminOnly: true } }
    ]
  },
  { path: '**', redirectTo: '' }
];
