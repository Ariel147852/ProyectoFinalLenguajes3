import { ChatService } from '../../core/services/chat.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { DatosFinancieros } from '../../core/models/user.model';

type CobroField = keyof DatosFinancieros;
type FieldErrors = Partial<Record<CobroField, string>>;

@Component({
  selector: 'app-financial-data',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './financial-data.html',
  styleUrls: ['../profile/profile-shared.css', './financial-data.css']
})
export class FinancialDataComponent implements OnInit {
  banco = 'Banco Pichincha';
  tipoCuenta = 'Cuenta de Ahorros';
  numeroCuenta = '';
  titular = '';
  telefonoDeUna = '';
  qrDeUnaUrl = '';
  private readonly destroyRef = inject(DestroyRef);
  private savedData: DatosFinancieros = {};
  protected readonly editing = signal(false);
  protected readonly errors = signal<FieldErrors>({});
  protected readonly loadFailed = signal(false);
  protected readonly readingQr = signal(false);
  isLoading = signal<boolean>(false);
  isSaving = signal<boolean>(false);
  feedbackMessage = signal<string>('');
  feedbackType = signal<'success' | 'error'>('success');

  bancosDisponibles = [
    'Banco Pichincha',
    'Banco Guayaquil',
    'Produbanco',
    'Banco del Pacífico',
    'Banco Bolivariano',
    'Cooperativa JEP',
    'Cooperativa Policía Nacional',
    'DeUna (Banco Pichincha)'
  ];

  constructor(public authService: AuthService) {
    inject(ChatService).changes('profile').pipe(takeUntilDestroyed()).subscribe(() => {
      if (!this.editing()) this.loadData();
    });
  }

  ngOnInit(): void {
    this.loadData();
  }

  loadData(): void {
    if (this.isLoading() || this.editing()) return;
    this.isLoading.set(true);
    this.loadFailed.set(false);
    this.authService.getDatosFinancieros().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res) => {
        this.isLoading.set(false);
        if (res.success && res.data) {
          this.savedData = res.data;
          this.applySavedData();
        } else {
          this.loadFailed.set(true);
        }
      },
      error: () => {
        this.isLoading.set(false);
        this.loadFailed.set(true);
      }
    });
  }

  private applySavedData(): void {
    const data = this.savedData;
    this.banco = data.banco || 'Banco Pichincha';
    this.tipoCuenta = data.tipoCuenta || 'Cuenta de Ahorros';
    this.numeroCuenta = data.numeroCuenta || '';
    this.titular = data.titular || this.authService.currentUser()?.nombre || '';
    this.telefonoDeUna = data.telefonoDeUna || '';
    this.qrDeUnaUrl = data.qrDeUnaUrl || '';
  }

  protected startEditing(): void {
    if (this.isLoading() || this.loadFailed()) return;
    this.feedbackMessage.set('');
    this.editing.set(true);
  }

  protected cancelEditing(): void {
    if (this.isSaving() || this.readingQr()) return;
    this.applySavedData();
    this.errors.set({});
    this.feedbackMessage.set('');
    this.editing.set(false);
  }

  protected clearError(field: CobroField): void {
    this.errors.update(errors => ({ ...errors, [field]: undefined }));
  }

  protected checkDigits(field: 'numeroCuenta' | 'telefonoDeUna'): string | undefined {
    const value = this[field].trim();
    if (!value || /^\d{10}$/.test(value.replace(/[\s-]/g, ''))) return undefined;
    return field === 'numeroCuenta'
      ? 'El número de cuenta debe tener exactamente 10 dígitos.'
      : 'El celular DeUna debe tener exactamente 10 dígitos.';
  }

  protected validateDigits(field: 'numeroCuenta' | 'telefonoDeUna'): void {
    this.errors.update(errors => ({ ...errors, [field]: this.checkDigits(field) }));
  }

  protected async onQrSelected(event: Event): Promise<void> {
    if (!this.editing() || this.isSaving() || this.readingQr()) return;
    const target = event.target as HTMLInputElement;
    const file = target.files?.[0];
    if (!file) return;
    target.value = '';
    this.clearError('qrDeUnaUrl');

    if (file.size > 8 * 1024 * 1024) {
      this.errors.update(errors => ({ ...errors, qrDeUnaUrl: 'La imagen debe pesar como máximo 8 MB.' }));
      return;
    }

    if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
      this.errors.update(errors => ({ ...errors, qrDeUnaUrl: 'Selecciona una imagen PNG o JPG.' }));
      return;
    }

    this.readingQr.set(true);
    try {
      const image = await createImageBitmap(file);
      image.close();
      this.qrDeUnaUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
    } catch {
      this.errors.update(errors => ({ ...errors, qrDeUnaUrl: 'No se pudo abrir la imagen. Selecciona otro archivo.' }));
    } finally {
      this.readingQr.set(false);
    }
  }

  protected removeQr(): void {
    if (!this.editing() || this.isSaving() || this.readingQr()) return;
    this.qrDeUnaUrl = '';
    this.clearError('qrDeUnaUrl');
  }

  onSubmit(): void {
    if (!this.editing() || this.isSaving() || this.readingQr()) return;
    this.feedbackMessage.set('');

    const errors: FieldErrors = {};
    const banco = this.banco.trim();
    if (banco.length < 2 || banco.length > 80 || !/\p{L}/u.test(banco)) {
      errors.banco = 'Ingresa el nombre del banco o cooperativa (2 a 80 caracteres).';
    }
    if (this.tipoCuenta !== 'Cuenta de Ahorros' && this.tipoCuenta !== 'Cuenta Corriente' && this.tipoCuenta !== this.savedData.tipoCuenta) {
      errors.tipoCuenta = 'Selecciona un tipo de cuenta.';
    }
    const titular = this.titular.trim();
    if (titular.length < 3 || titular.length > 60 || !/\p{L}/u.test(titular)) {
      errors.titular = 'Ingresa el nombre del titular (3 a 60 caracteres).';
    }

    const numeroCuenta = this.numeroCuenta.replace(/[\s-]/g, '');
    const telefonoDeUna = this.telefonoDeUna.replace(/[\s-]/g, '');
    const accountError = this.checkDigits('numeroCuenta');
    const phoneError = this.checkDigits('telefonoDeUna');
    if (accountError) errors.numeroCuenta = accountError;
    if (phoneError) errors.telefonoDeUna = phoneError;
    if (!numeroCuenta && !telefonoDeUna && !this.qrDeUnaUrl) {
      errors.numeroCuenta ??= 'Ingresa una cuenta bancaria o configura un método de cobro DeUna.';
    }
    if (this.errors().qrDeUnaUrl) errors.qrDeUnaUrl = this.errors().qrDeUnaUrl;
    this.errors.set(errors);
    if (Object.keys(errors).length) return;

    this.isSaving.set(true);

    const payload: DatosFinancieros = {
      banco,
      tipoCuenta: this.tipoCuenta,
      numeroCuenta,
      titular,
      telefonoDeUna,
      qrDeUnaUrl: this.qrDeUnaUrl
    };

    this.authService.updateDatosFinancieros(payload).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res) => {
        this.isSaving.set(false);
        if (!res.success || !res.data) {
          this.feedbackMessage.set(res.message || 'No se pudieron guardar los datos de cobro');
          this.feedbackType.set('error');
          return;
        }
        this.savedData = res.data;
        this.applySavedData();
        this.editing.set(false);
        this.feedbackMessage.set('Datos de cobro guardados.');
        this.feedbackType.set('success');
      },
      error: (err) => {
        this.isSaving.set(false);
        if (err.error?.errors) this.errors.set(err.error.errors);
        this.feedbackMessage.set(err.error?.message || 'Error al guardar los datos financieros');
        this.feedbackType.set('error');
      }
    });
  }
}

