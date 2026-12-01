import { Routes } from '@angular/router';
import { HomeComponent } from './features/home/home';
import { CatalogComponent } from './features/tools/catalog/catalog';
import { ToolDetailComponent } from './features/tools/tool-detail/tool-detail';
import { ToolFormComponent } from './features/tools/tool-form/tool-form';
import { MapViewComponent } from './features/map/map-view/map-view';
import { LoginComponent } from './features/auth/login/login';
import { RegisterComponent } from './features/auth/register/register';
import { LoanDashboardComponent } from './features/loans/loan-dashboard/loan-dashboard';
import { AdminDashboardComponent } from './features/admin/admin-dashboard/admin-dashboard';
import { SubscriptionComponent } from './features/subscription/subscription';
import { FinancialDataComponent } from './features/financial-data/financial-data';
import { authGuard, guestGuard } from './core/guards/auth.guard';
import { PrivateLayoutComponent } from './shared/layouts/main-layout/main-layout';
import { PublicLayoutComponent } from './shared/layouts/public-layout/public-layout';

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
      { path: 'map', component: MapViewComponent },
      { path: 'profile', loadComponent: () => import('./features/profile/profile').then(module => module.ProfileComponent) },
      { path: 'subscription', component: SubscriptionComponent },
      { path: 'financial-data', component: FinancialDataComponent },
      { path: 'tools/new', component: ToolFormComponent },
      { path: 'tools/:id', component: ToolDetailComponent },
      { path: 'loans', component: LoanDashboardComponent },
      { path: 'admin', component: AdminDashboardComponent, data: { adminOnly: true } }
    ]
  },
  { path: '**', redirectTo: '' }
];
