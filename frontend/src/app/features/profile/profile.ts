import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ChatService } from '../../core/services/chat.service';
import { EMPTY, catchError, switchMap } from 'rxjs';
import { FormsModule, NgForm } from '@angular/forms';
import { AuthService } from '../../core/services/auth.service';
import { Profile, ProfileChanges } from '../../core/models/user.model';

@Component({
  selector: 'app-profile',
  imports: [FormsModule],
  templateUrl: './profile.html',
  styleUrl: './profile.css'
})
export class ProfileComponent {
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly profile = signal<Profile | null>(null);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly editing = signal(false);
  protected readonly feedback = signal<{ error: boolean; text: string } | null>(null);

  protected readonly fields = [
    { key: 'nombre', label: 'Nombres y apellidos', type: 'text', autocomplete: 'name', max: 60,
      pattern: '.*\\S.*', required: true, hint: 'Ingresa tu nombre completo.' },
    { key: 'email', label: 'Correo electrónico', type: 'email', autocomplete: 'email', max: 254,
      pattern: '[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}', required: true, hint: 'Ingresa un correo válido.' },
    { key: 'telefono', label: 'Número de teléfono', type: 'tel', autocomplete: 'tel', max: 10,
      pattern: '[0-9]{10}', required: false, hint: 'Ingresa 10 dígitos.' },
    { key: 'direccionZona', label: 'Dirección o sector', type: 'text', autocomplete: 'street-address', max: 200,
      pattern: '.*', required: false, hint: 'La dirección puede tener hasta 200 caracteres.' }
  ] as const;

  protected draft: Record<keyof ProfileChanges, string> = { nombre: '', email: '', telefono: '', direccionZona: '' };

  constructor() {
    this.load();
    inject(ChatService).changes('profile').pipe(
      switchMap(() => this.auth.getProfile().pipe(catchError(() => EMPTY))),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(({ data }) => {
      const previous = this.profile();
      if (!previous || this.saving()) return;
      const oldValues = this.formValues(previous);
      const newValues = this.formValues(data);
      const draft = { ...this.draft };
      for (const { key } of this.fields) {
        if (draft[key] === oldValues[key]) draft[key] = newValues[key];
      }
      this.profile.set(data);
      this.draft = draft;
    });
  }

  protected load(): void {
    this.loading.set(true);
    this.feedback.set(null);
    this.auth.getProfile().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ data }) => {
        this.profile.set(data);
        this.draft = this.formValues(data);
        this.loading.set(false);
      },
      error: error => {
        this.feedback.set({ error: true, text: error.error?.message || 'No se pudo cargar tu perfil.' });
        this.loading.set(false);
      }
    });
  }

  protected startEditing(): void {
    this.editing.set(true);
    this.feedback.set(null);
  }

  protected cancel(form: NgForm): void {
    const profile = this.profile();
    if (!profile) return;
    this.draft = this.formValues(profile);
    form.resetForm(this.draft);
    this.editing.set(false);
    this.feedback.set(null);
  }

  protected save(form: NgForm): void {
    const profile = this.profile();
    if (!profile || this.saving() || !this.editing()) return;
    if (form.invalid) {
      form.control.markAllAsTouched();
      return;
    }

    const original = this.formValues(profile);
    const changes: ProfileChanges = {};
    for (const { key } of this.fields) {
      const value = this.draft[key].trim();
      if (value !== original[key]) changes[key] = value;
    }
    if (!Object.keys(changes).length) {
      form.resetForm(original);
      this.editing.set(false);
      return;
    }

    this.saving.set(true);
    this.feedback.set(null);
    this.auth.updateProfile(changes).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ data, message }) => {
        this.profile.set({ ...profile, ...data });
        this.draft = this.formValues(data);
        form.resetForm(this.draft);
        this.feedback.set({ error: false, text: message });
        this.saving.set(false);
        this.editing.set(false);
      },
      error: error => {
        this.feedback.set({ error: true, text: error.error?.message || 'No se pudieron guardar los cambios.' });
        this.saving.set(false);
      }
    });
  }

  private formValues(profile: Profile): typeof this.draft {
    return {
      nombre: profile.nombre,
      email: profile.email,
      telefono: profile.telefono ?? '',
      direccionZona: profile.direccionZona ?? ''
    };
  }
}
