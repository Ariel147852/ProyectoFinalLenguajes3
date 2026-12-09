import { ChatService } from '../../../core/services/chat.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import { DestroyRef, inject } from '@angular/core';
import { Component, OnInit, signal, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { ToolService } from '../../../core/services/tool.service';
import { Tool } from '../../../core/models/tool.model';

@Component({
  selector: 'app-catalog',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './catalog.html',
  styleUrls: ['./catalog.css']
})
export class CatalogComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  readonly ownView = this.route.snapshot.data['ownTools'] === true;
  readonly favoriteView = this.route.snapshot.data['favorites'] === true;
  readonly favoriteTools = signal<Tool[]>([]);
  tools = signal<Tool[]>([]);
  isLoading = signal<boolean>(true);
  selectedCategory = signal<string>('todas');
  searchQuery = signal<string>('');
  errorMessage = signal<string>('');

  categories = [
    { id: 'todas', label: 'Todas las categorías' },
    { id: 'electricas', label: 'Eléctricas' },
    { id: 'manuales', label: 'Manuales' },
    { id: 'jardineria', label: 'Jardinería' },
    { id: 'construccion', label: 'Construcción' },
    { id: 'fontaneria', label: 'Fontanería' },
    { id: 'pintura', label: 'Pintura' },
    { id: 'otros', label: 'Otros' }
  ];

  private toolsRequest?: Subscription;
  private favoritesRequest?: Subscription;
  readonly favoritePending = signal<string[]>([]);

  constructor(
    private destroyRef: DestroyRef,
    private chatService: ChatService,
    private toolService: ToolService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.loadFavorites();
    this.loadCategories();
    this.chatService.changes('tools', 'favorites').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadFavorites());
    this.chatService.changes('tools', 'availability').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (!this.favoriteView) this.loadTools(false);
    });
    this.route.queryParams.subscribe(params => {
      if (params['categoria']) {
        this.selectedCategory.set(params['categoria']);
      }
      if (!this.favoriteView) this.loadTools();
    });
  }

  private loadCategories(): void {
    const reload = () => this.toolService.getCategories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ data }) => this.categories = [{ id: 'todas', label: 'Todas las categorías' }, ...data.map(item => ({ id: item.slug, label: item.label }))],
      error: () => {}
    });
    reload();
    this.chatService.changes('categories').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(reload);
  }

  private loadFavorites(): void {
    this.favoritesRequest?.unsubscribe();
    this.favoritesRequest = this.toolService.getFavorites().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ data }) => {
        this.favoriteTools.set(data);
        if (this.favoriteView) {
          this.tools.set(data);
          this.isLoading.set(false);
        }
      },
      error: () => {
        if (this.favoriteView) {
          this.errorMessage.set('No se pudieron cargar los favoritos.');
          this.isLoading.set(false);
        }
      }
    });
  }

  isFavorite(id: string): boolean {
    return this.favoriteTools().some(tool => tool._id === id);
  }

  toggleFavorite(id: string): void {
    if (this.favoritePending().includes(id)) return;
    const wasFavorite = this.isFavorite(id);
    this.favoritePending.update(ids => [...ids, id]);
    this.toolService.setFavorite(id, !wasFavorite).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        const tool = this.tools().find(item => item._id === id);
        this.favoriteTools.update(items => wasFavorite ? items.filter(item => item._id !== id) : tool ? [...items, tool] : items);
        this.favoritePending.update(ids => ids.filter(item => item !== id));
        this.loadFavorites();
      },
      error: () => {
        this.favoritePending.update(ids => ids.filter(item => item !== id));
        this.errorMessage.set('No se pudo actualizar el favorito.');
      }
    });
  }

  loadTools(showLoading = true): void {
    if (showLoading) this.isLoading.set(true);
    this.errorMessage.set('');

    this.toolsRequest?.unsubscribe();
    this.toolsRequest = (this.ownView ? this.toolService.getOwnTools() : this.toolService.getTools(this.selectedCategory(), this.searchQuery()))
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res) => {
        this.isLoading.set(false);
        if (res.success && res.data) {
          this.tools.set(res.data);
        }
        this.cdr.markForCheck();
      },
      error: (err) => {
        this.isLoading.set(false);
        this.errorMessage.set(err.error?.message || 'Error al cargar el catálogo de herramientas');
        this.cdr.markForCheck();
      }
    });
  }

  withdraw(id: string): void {
    if (!this.ownView || !window.confirm('¿Retirar esta herramienta del catálogo?')) return;
    this.toolService.deleteTool(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => this.loadTools(false),
      error: () => this.errorMessage.set('No se pudo retirar la herramienta.')
    });
  }

  onFilterChange(category: string): void {
    this.selectedCategory.set(category);
    this.loadTools();
  }

  onSearch(): void {
    this.loadTools();
  }

  updateSearchQuery(query: string): void {
    this.searchQuery.set(query);
  }
}
