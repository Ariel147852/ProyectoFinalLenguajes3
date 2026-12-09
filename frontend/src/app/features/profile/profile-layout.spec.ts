import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { NEVER, of } from 'rxjs';
import { routes } from '../../app.routes';
import { AuthService } from '../../core/services/auth.service';
import { ChatService } from '../../core/services/chat.service';
import { PrivateLayoutComponent } from '../../shared/layouts/main-layout/main-layout';

describe('Mi perfil', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: {
          verifySession: () => of('valid'),
          getProfile: () => of({ data: { nombre: 'Ana Pérez', email: 'ana@example.invalid' } }),
          getDatosFinancieros: () => of({ success: true, data: { titular: 'Ana Pérez' } })
        } },
        { provide: ChatService, useValue: { changes: () => NEVER } }
      ]
    }).overrideComponent(PrivateLayoutComponent, { set: { template: '<router-outlet />' } });
  });

  it('redirects legacy settings links and highlights the corresponding profile tab', async () => {
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);

    for (const [previous, current, label] of [
      ['/settings', '/profile', 'Datos personales'],
      ['/financial-data', '/profile/financial-data', 'Datos de cobro'],
      ['/subscription', '/profile/subscription', 'Plan y suscripción']
    ]) {
      await harness.navigateByUrl(previous);
      expect(router.url).toBe(current);
      expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toBe('Mi perfil');
      const activeTabs = harness.routeNativeElement?.querySelectorAll('.profile-tabs [aria-current="page"]');
      expect(activeTabs?.length).toBe(1);
      expect(activeTabs?.[0].textContent?.trim()).toBe(label);
    }
  });

  it('shows an inline error for account and DeUna numbers that do not have ten digits', async () => {
    const harness = await RouterTestingHarness.create('/profile/financial-data');
    const page = harness.routeNativeElement!;
    page.querySelector<HTMLButtonElement>('.financial-header button')!.click();
    harness.detectChanges();
    await harness.fixture.whenStable();

    const account = page.querySelector<HTMLInputElement>('#numeroCuenta')!;
    const phone = page.querySelector<HTMLInputElement>('#telefonoDeUna')!;
    for (const { input, invalid, errorId } of [
      { input: account, invalid: '012345678', errorId: '#cuenta-error' },
      { input: phone, invalid: '01234567890', errorId: '#telefono-error' }
    ]) {
      input.value = invalid;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('blur'));
      harness.detectChanges();
      expect(page.querySelector(errorId)?.textContent).toContain('exactamente 10 dígitos');

      input.value = '01 2345-6789';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('blur'));
      harness.detectChanges();
      expect(page.querySelector(errorId)?.textContent).toBe('');
    }
  });
});
