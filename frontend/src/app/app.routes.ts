import { Routes } from '@angular/router';
import { HomeComponent } from './features/home/home';
import { CatalogComponent } from './features/tools/catalog/catalog';
import { ToolDetailComponent } from './features/tools/tool-detail/tool-detail';
import { ToolFormComponent } from './features/tools/tool-form/tool-form';
import { LoginComponent } from './features/auth/login/login';
import { RegisterComponent } from './features/auth/register/register';
import { SubscriptionComponent } from './features/subscription/subscription';
import { FinancialDataComponent } from './features/financial-data/financial-data';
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
      { path: 'settings', loadComponent: () => import('./features/account-links').then(module => module.SettingsComponent) },
      { path: 'help', loadComponent: () => import('./features/account-links').then(module => module.HelpComponent) },
      { path: 'loan-history', loadComponent: loanDashboard, data: { loanView: 'history', userOnly: true } },
      { path: 'favorites', component: CatalogComponent, data: { favorites: true } },
      { path: 'notifications', loadComponent: () => import('./features/notifications').then(module => module.NotificationsComponent) },
      { path: 'map', loadComponent: () => import('./features/map/map-view/map-view').then(module => module.MapViewComponent) },
      { path: 'profile', loadComponent: () => import('./features/profile/profile').then(module => module.ProfileComponent) },
      { path: 'subscription', component: SubscriptionComponent },
      { path: 'financial-data', component: FinancialDataComponent },
      { path: 'tools/new', component: ToolFormComponent },
      { path: 'tools/:id/edit', component: ToolFormComponent, data: { userOnly: true } },
      { path: 'tools/:id', component: ToolDetailComponent },
      { path: 'loans', loadComponent: loanDashboard, data: { userOnly: true } },
      { path: 'admin', loadComponent: () => import('./features/admin/admin-dashboard/admin-dashboard').then(module => module.AdminDashboardComponent), data: { adminOnly: true } }
    ]
  },
  { path: '**', redirectTo: '' }
];
