import { ChatService } from '../../../core/services/chat.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DestroyRef, Component, OnInit, OnDestroy, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ToolService } from '../../../core/services/tool.service';
import { PaymentService } from '../../../core/services/payment.service';
import { SubscriptionStatus } from '../../../core/models/payment.model';

const KNOWN_QUITO_ZONES: Record<string, [number, number]> = {
  quitumbe: [-0.2924, -78.5453],
  guamani: [-0.3125, -78.5542],
  solanda: [-0.2654, -78.5389],
  chillogallo: [-0.2789, -78.5567],
  recreo: [-0.2512, -78.5221],
  chimbacalle: [-0.2367, -78.5145],
  centro: [-0.2201, -78.5123],
  floresta: [-0.2054, -78.4832],
  mariscal: [-0.2015, -78.4912],
  carolina: [-0.1807, -78.4849],
  inaquito: [-0.1753, -78.4856],
  cotocollao: [-0.1145, -78.4967],
  carcelen: [-0.0956, -78.4789],
  carapungo: [-0.0968, -78.4526],
  calderon: [-0.0983, -78.4234],
  cumbaya: [-0.2041, -78.4357],
  tumbaco: [-0.2111, -78.4012],
  chillos: [-0.3056, -78.4581],
  sangolqui: [-0.3344, -78.4475],
  condado: [-0.1112, -78.5045]
};

@Component({
  selector: 'app-tool-form',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './tool-form.html',
  styleUrls: ['./tool-form.css']
})
export class ToolFormComponent implements OnInit, OnDestroy {
  nombre = '';
  descripcion = '';
  categoria = 'electricas';
  estadoFisico = 'bueno';
  imagenUrl = '';
  direccionZona = '';
  maxDiasPrestamo = 7;

  // Coordenadas iniciales (Quito)
  latitud = -0.1807;
  longitud = -78.4678;

  editId = '';
  private otherImages: string[] = [];
  isLoading = false;
  errorMessage = '';
  subStatus = signal<SubscriptionStatus | null>(null);

  private readonly sanitizer = inject(DomSanitizer);

  // Google Maps Embed & Geocodificación
  googleMapUrl = signal<SafeResourceUrl>(this.buildGoogleMapUrl('Quito, Ecuador'));
  isGeocoding = signal<boolean>(false);
  private geocodeTimer: ReturnType<typeof setTimeout> | null = null;

  // Drag & Drop de imagen
  isDraggingOver = signal<boolean>(false);
  imageError = signal<string>('');
  uploadedFileName = signal<string>('');

  categories = [
    { id: 'electricas', label: 'Eléctricas' },
    { id: 'manuales', label: 'Manuales' },
    { id: 'jardineria', label: 'Jardinería' },
    { id: 'construccion', label: 'Construcción' },
    { id: 'fontaneria', label: 'Fontanería' },
    { id: 'pintura', label: 'Pintura' },
    { id: 'otros', label: 'Otros' }
  ];

  constructor(
    private destroyRef: DestroyRef,
    private chatService: ChatService,
    private toolService: ToolService,
    private paymentService: PaymentService,
    private route: ActivatedRoute,
    private router: Router
  ) {}

  ngOnInit(): void {
    this.editId = this.route.snapshot.paramMap.get('id') ?? '';
    if (this.editId) this.loadExisting();
    else this.checkSubscription();
    this.loadCategories();
    this.chatService.changes('categories').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadCategories());
    this.chatService.changes('subscription').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (!this.editId) this.checkSubscription();
    });
  }

  ngOnDestroy(): void {
    if (this.geocodeTimer) {
      clearTimeout(this.geocodeTimer);
    }
  }

  private buildGoogleMapUrl(query: string): SafeResourceUrl {
    const clean = query.trim() || 'Quito, Ecuador';
    const url = `https://maps.google.com/maps?q=${encodeURIComponent(clean)}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  }

  onDireccionChange(): void {
    if (this.geocodeTimer) {
      clearTimeout(this.geocodeTimer);
    }
    const raw = this.direccionZona.trim();
    if (!raw) {
      this.googleMapUrl.set(this.buildGoogleMapUrl('Quito, Ecuador'));
      return;
    }

    this.geocodeTimer = setTimeout(() => {
      this.buscarEnGoogleMaps(raw);
    }, 550);
  }

  buscarEnGoogleMaps(rawAddress?: string): void {
    const raw = (rawAddress ?? this.direccionZona).trim();
    if (!raw) return;

    const hasCountry = /ecuador|quito|guayaquil|cuenca/i.test(raw);
    const fullQuery = hasCountry ? raw : `${raw}, Quito, Ecuador`;
    this.googleMapUrl.set(this.buildGoogleMapUrl(fullQuery));

    // Verificar sectores conocidos primero para respuesta instantánea
    const normalized = raw.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    for (const [key, coords] of Object.entries(KNOWN_QUITO_ZONES)) {
      if (normalized.includes(key)) {
        this.latitud = coords[0];
        this.longitud = coords[1];
        break;
      }
    }

    // Geocodificación precisa en segundo plano
    this.isGeocoding.set(true);
    fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(fullQuery)}`)
      .then(res => res.json())
      .then((results: Array<{ lat: string; lon: string }>) => {
        if (results && results.length > 0) {
          this.latitud = Number(parseFloat(results[0].lat).toFixed(5));
          this.longitud = Number(parseFloat(results[0].lon).toFixed(5));
        }
      })
      .catch(() => {})
      .finally(() => {
        this.isGeocoding.set(false);
      });
  }

  private loadExisting(): void {
    this.isLoading = true;
    this.toolService.getOwnTools().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ data }) => {
        const tool = data.find(item => item._id === this.editId);
        if (!tool) {
          this.errorMessage = 'No puedes editar esta herramienta.';
          void this.router.navigate(['/my-tools']);
          return;
        }
        this.nombre = tool.nombre;
        this.descripcion = tool.descripcion;
        this.direccionZona = tool.direccionZona;
        this.categoria = tool.categoria;
        this.estadoFisico = tool.estadoFisico;
        this.maxDiasPrestamo = tool.maxDiasPrestamo;
        this.imagenUrl = tool.imagenes[0] ?? '';
        this.otherImages = tool.imagenes.slice(1);
        [this.longitud, this.latitud] = tool.ubicacion.coordinates;
        if (this.direccionZona) {
          const hasCountry = /ecuador|quito|guayaquil|cuenca/i.test(this.direccionZona);
          this.googleMapUrl.set(this.buildGoogleMapUrl(hasCountry ? this.direccionZona : `${this.direccionZona}, Quito, Ecuador`));
        } else {
          this.googleMapUrl.set(this.buildGoogleMapUrl(`${this.latitud},${this.longitud}`));
        }
        this.loadCategories();
        this.isLoading = false;
      },
      error: () => {
        this.errorMessage = 'No se pudo cargar la herramienta.';
      }
    });
  }

  checkSubscription(): void {
    this.paymentService.getMiEstadoSuscripcion().subscribe({
      next: (res) => {
        if (res.success && res.data) {
          this.subStatus.set(res.data);
        }
      }
    });
  }

  private loadCategories(): void {
    this.toolService.getCategories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ data }) => {
        this.categories = data.filter(item => item.active || (!!this.editId && item.slug === this.categoria)).map(item => ({ id: item.slug, label: item.label }));
        if (!this.categories.some(item => item.id === this.categoria)) this.categoria = this.categories[0]?.id ?? '';
      },
      error: () => {}
    });
  }

  // Drag & Drop y selección de imagen
  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDraggingOver.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDraggingOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDraggingOver.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      this.processImageFile(file);
    }
  }

  onFileSelected(event: Event): void {
    const target = event.target as HTMLInputElement;
    const file = target.files?.[0];
    if (file) {
      this.processImageFile(file);
    }
    target.value = '';
  }

  private processImageFile(file: File): void {
    this.imageError.set('');
    if (!file.type.startsWith('image/')) {
      this.imageError.set('Solo se admiten archivos de imagen (PNG, JPG, WEBP)');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      this.imageError.set('La imagen no debe superar los 8 MB');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onload = () => {
        const maxDim = 1000;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        this.imagenUrl = ctx ? (ctx.drawImage(img, 0, 0, width, height), canvas.toDataURL('image/jpeg', 0.8)) : dataUrl;
        this.uploadedFileName.set(file.name);
      };
      img.onerror = () => {
        this.imagenUrl = dataUrl;
        this.uploadedFileName.set(file.name);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  clearImage(): void {
    this.imagenUrl = '';
    this.uploadedFileName.set('');
    this.imageError.set('');
  }

  onlyNumbers(event: KeyboardEvent): boolean {
    const charCode = event.which ? event.which : event.keyCode;
    if (charCode <= 31) {
      return true;
    }
    if (charCode < 48 || charCode > 57) {
      event.preventDefault();
      return false;
    }
    return true;
  }

  onSubmit(): void {
    if (this.isLoading) return;
    if (!this.nombre.trim() || !this.descripcion.trim() || !this.direccionZona.trim()) {
      this.errorMessage = 'Por favor complete todos los campos obligatorios';
      return;
    }

    const dias = Number(this.maxDiasPrestamo);
    if (isNaN(dias) || dias < 1 || dias > 30 || !Number.isInteger(dias)) {
      this.errorMessage = 'El máximo de días de préstamo debe ser un número entero entre 1 y 30';
      return;
    }

    this.isLoading = true;
    this.errorMessage = '';

    const payload = {
      nombre: this.nombre,
      descripcion: this.descripcion,
      categoria: this.categoria,
      estadoFisico: this.estadoFisico,
      imagenes: [...(this.imagenUrl ? [this.imagenUrl] : []), ...this.otherImages],
      latitud: this.latitud,
      longitud: this.longitud,
      direccionZona: this.direccionZona,
      maxDiasPrestamo: Number(this.maxDiasPrestamo)
    };

    const operation = this.editId
      ? this.toolService.updateTool(this.editId, { ...payload, estadoFisico: this.estadoFisico as 'excelente' | 'bueno' | 'regular' })
      : this.toolService.createTool(payload);

    operation.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res) => {
        this.isLoading = false;
        if (res.success) {
          this.router.navigate(['/tools', res.data._id]);
        }
      },
      error: (err) => {
        this.isLoading = false;
        this.errorMessage = err.error?.message || 'Error al publicar la herramienta';
      }
    });
  }
}
