import { ChatService } from '../../../core/services/chat.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import { DestroyRef } from '@angular/core';
import { Component, AfterViewInit, OnDestroy, signal, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import * as L from 'leaflet';
import { ToolService } from '../../../core/services/tool.service';
import { Tool } from '../../../core/models/tool.model';

@Component({
  selector: 'app-map-view',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './map-view.html',
  styleUrls: ['./map-view.css']
})
export class MapViewComponent implements AfterViewInit, OnDestroy {
  // Centro inicial por defecto (Quito Metropolitano)
  userLat = -0.1807;
  userLng = -78.4678;
  radiusKm = 10;
  selectedCategory = 'todas';
  availability = 'all';
  sector = '';
  selected = signal<Tool | null>(null);

  tools = signal<Tool[]>([]);
  isLoading = signal<boolean>(false);
  statusMessage = signal<string>('Obteniendo tu ubicación para buscar herramientas cercanas...');

  private nearbyRequest?: Subscription;
  private sectorTimer?: ReturnType<typeof setTimeout>;
  private resizeObserver?: ResizeObserver;
  private map: L.Map | null = null;
  private userMarker: L.Marker | null = null;
  private radiusCircle: L.Circle | null = null;
  private toolsLayerGroup = L.layerGroup();

  categories = [
    { id: 'todas', label: 'Todas' },
    { id: 'electricas', label: 'Eléctricas' },
    { id: 'manuales', label: 'Manuales' },
    { id: 'jardineria', label: 'Jardinería' },
    { id: 'construccion', label: 'Construcción' },
    { id: 'fontaneria', label: 'Fontanería' },
    { id: 'pintura', label: 'Pintura' }
  ];

  constructor(
    private destroyRef: DestroyRef,
    private chatService: ChatService,
    private toolService: ToolService,
    private cdr: ChangeDetectorRef
  ) {}

  ngAfterViewInit(): void {
    this.initMap();
    if (this.map) {
      this.resizeObserver = new ResizeObserver(() => this.map?.invalidateSize({ pan: false }));
      this.resizeObserver.observe(this.map.getContainer());
    }
    this.detectUserLocation();
    this.loadCategories();
    this.chatService.changes('categories').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadCategories());
    this.chatService.changes('tools', 'availability', 'user-names').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadNearbyTools(false));
  }

  private loadCategories(): void {
    this.toolService.getCategories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ data }) => this.categories = [{ id: 'todas', label: 'Todas' }, ...data.map(item => ({ id: item.slug, label: item.label }))],
      error: () => {}
    });
  }

  ngOnDestroy(): void {
    if (this.sectorTimer) clearTimeout(this.sectorTimer);
    this.resizeObserver?.disconnect();
    if (this.map) {
      this.map.remove();
      this.map = null;
    }
  }

  private initMap(): void {
    this.map = L.map('main-map').setView([this.userLat, this.userLng], 13);

    const googleStreets = L.tileLayer('https://{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
      attribution: '© Google Maps | Tool Library'
    }).addTo(this.map);

    const googleHybrid = L.tileLayer('https://{s}.google.com/vt/lyrs=s,h&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
      attribution: '© Google Maps Satélite | Tool Library'
    });

    L.control.layers(
      {
        '🗺️ Google Maps': googleStreets,
        '🛰️ Satélite': googleHybrid
      },
      undefined,
      { position: 'topright' }
    ).addTo(this.map);

    this.toolsLayerGroup.addTo(this.map);
    this.map.on('zoomend', () => this.renderToolMarkers());
  }

  private detectUserLocation(): void {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          this.userLat = pos.coords.latitude;
          this.userLng = pos.coords.longitude;
          this.statusMessage.set('Ubicación detectada con éxito vía GPS.');
          this.updateUserVisuals();
          this.loadNearbyTools();
          this.cdr.markForCheck();
        },
        () => {
          this.statusMessage.set('Ubicación comunitaria por defecto activada.');
          this.updateUserVisuals();
          this.loadNearbyTools();
          this.cdr.markForCheck();
        }
      );
    } else {
      this.updateUserVisuals();
      this.loadNearbyTools();
    }
  }

  updateUserVisuals(): void {
    if (!this.map) return;

    this.map.setView([this.userLat, this.userLng], 13);

    if (this.userMarker) {
      this.userMarker.setLatLng([this.userLat, this.userLng]);
    } else {
      const userIcon = L.divIcon({
        className: 'user-pin-wrapper',
        html: '<div class="user-pulse-marker"></div>',
        iconSize: [20, 20],
        iconAnchor: [10, 10]
      });

      this.userMarker = L.marker([this.userLat, this.userLng], { icon: userIcon })
        .addTo(this.map)
        .bindPopup('<strong>Tu ubicación actual</strong>');
    }

    if (this.radiusCircle) {
      this.radiusCircle.setLatLng([this.userLat, this.userLng]);
      this.radiusCircle.setRadius(this.radiusKm * 1000);
    } else {
      this.radiusCircle = L.circle([this.userLat, this.userLng], {
        radius: this.radiusKm * 1000,
        color: '#d97706',
        fillColor: '#f59e0b',
        fillOpacity: 0.12,
        weight: 2
      }).addTo(this.map);
    }
  }

  loadNearbyTools(showLoading = true): void {
    if (showLoading) this.isLoading.set(true);
    this.nearbyRequest?.unsubscribe();

    this.nearbyRequest = this.toolService
      .getNearbyTools(this.userLat, this.userLng, this.radiusKm, this.selectedCategory, this.availability, this.sector)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.isLoading.set(false);
          if (res.success && res.data) {
            this.tools.set(res.data);
            const id = this.selected()?._id;
            this.selected.set(res.data.find(tool => tool._id === id) ?? null);
            this.renderToolMarkers();
            if (this.sector.trim() && res.data.length > 0 && this.map) {
              const [toolLng, toolLat] = res.data[0].ubicacion.coordinates;
              this.map.setView([toolLat, toolLng], 14);
            }
          }
          this.cdr.markForCheck();
        },
        error: () => {
          this.isLoading.set(false);
          this.cdr.markForCheck();
        }
      });
  }

  private renderToolMarkers(): void {
    const map = this.map;
    if (!map) return;
    this.toolsLayerGroup.clearLayers();
    const groups = new Map<string, Tool[]>();
    for (const tool of this.tools()) {
      const [lng, lat] = tool.ubicacion.coordinates;
      const point = map.project([lat, lng]);
      const key = map.getZoom() < 16 ? Math.floor(point.x / 54) + ':' + Math.floor(point.y / 54) : tool._id;
      const group = groups.get(key) ?? [];
      group.push(tool);
      groups.set(key, group);
    }
    const colors: Record<string, string> = {
      electricas: '#b45309', manuales: '#1d4ed8', jardineria: '#047857',
      construccion: '#9a3412', fontaneria: '#0369a1', pintura: '#7e22ce'
    };
    for (const group of groups.values()) {
      const bounds = L.latLngBounds(group.map(tool => {
        const [lng, lat] = tool.ubicacion.coordinates;
        return [lat, lng];
      }));
      const item = group[0];
      const color = group.length > 1 ? '#0f172a' : colors[item.categoria] ?? '#334155';
      const content = group.length > 1 ? String(group.length) : '';
      const icon = L.divIcon({
        className: 'tool-marker',
        html: '<span style="display:grid;place-items:center;background:' + color +
          ';color:white;border:2px solid white;border-radius:50%;width:28px;height:28px;font-weight:700">' + content + '</span>',
        iconSize: [28, 28], iconAnchor: [14, 14]
      });
      const marker = L.marker(bounds.getCenter(), { icon, title: group.length > 1 ? group.length + ' herramientas' : item.nombre });
      marker.on('click', () => {
        if (group.length > 1) map.fitBounds(bounds, { maxZoom: 16, padding: [36, 36] });
        else this.selected.set(item);
      });
      this.toolsLayerGroup.addLayer(marker);
    }
  }

  onSectorChange(): void {
    if (this.sectorTimer) clearTimeout(this.sectorTimer);
    this.sectorTimer = setTimeout(() => {
      this.onFiltersApply();
    }, 300);
  }

  onFiltersApply(): void {
    if (this.radiusCircle) {
      this.radiusCircle.setRadius(this.radiusKm * 1000);
    }
    this.loadNearbyTools();
  }
}
