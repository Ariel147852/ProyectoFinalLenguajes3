import { API_BASE_URL } from '../api-endpoints';
import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { ApiResponse } from '../models/api.model';
import { Tool } from '../models/tool.model';
import { ToolAvailabilityResponse } from '../models/loan.model';

@Injectable({
  providedIn: 'root'
})
export class ToolService {
  private readonly API_URL = `${API_BASE_URL}/tools`;

  constructor(private http: HttpClient) {}

  getCategories() {
    return this.http.get<ApiResponse<{ slug: string; label: string; active: boolean }[]>>(`${this.API_URL}/categories`);
  }

  getOwnTools(): Observable<ApiResponse<Tool[]>> {
    return this.http.get<ApiResponse<Tool[]>>(`${this.API_URL}/mine`);
  }

  getFavorites(): Observable<ApiResponse<Tool[]>> {
    return this.http.get<ApiResponse<Tool[]>>(this.API_URL.replace(/\/tools$/, '/favorites'));
  }

  setFavorite(id: string, active: boolean): Observable<unknown> {
    return this.http.put(`${this.API_URL.replace(/\/tools$/, '/favorites')}/${id}`, { active });
  }

  getTools(categoria?: string, busqueda?: string, page: number = 1): Observable<ApiResponse<Tool[]>> {
    let params = new HttpParams().set('page', page.toString());
    if (categoria && categoria !== 'todas') {
      params = params.set('categoria', categoria);
    }
    if (busqueda && busqueda.trim()) {
      params = params.set('busqueda', busqueda.trim());
    }
    return this.http.get<ApiResponse<Tool[]>>(this.API_URL, { params });
  }

  getNearbyTools(lat: number, lng: number, maxDistanceKm: number = 10, categoria?: string, disponibilidad = 'all', sector = ''): Observable<ApiResponse<Tool[]>> {
    let params = new HttpParams()
      .set('lat', lat.toString())
      .set('lng', lng.toString())
      .set('maxDistanceKm', maxDistanceKm.toString())
      .set('disponibilidad', disponibilidad).set('sector', sector);

    if (categoria && categoria !== 'todas') {
      params = params.set('categoria', categoria);
    }

    return this.http.get<ApiResponse<Tool[]>>(`${this.API_URL}/nearby`, { params });
  }

  reportTool(id: string, detail: string) {
    return this.http.post(`${this.API_URL}/${id}/report`, { detail });
  }

  getToolById(id: string): Observable<ApiResponse<Tool>> {
    return this.http.get<ApiResponse<Tool>>(`${this.API_URL}/${id}`);
  }

  getToolAvailability(id: string): Observable<ApiResponse<ToolAvailabilityResponse>> {
    return this.http.get<ApiResponse<ToolAvailabilityResponse>>(`${this.API_URL}/${id}/availability`);
  }

  createTool(toolData: {
    nombre: string;
    descripcion: string;
    categoria: string;
    estadoFisico: string;
    imagenes: string[];
    latitud: number;
    longitud: number;
    direccionZona: string;
    maxDiasPrestamo: number;
  }): Observable<ApiResponse<Tool>> {
    return this.http.post<ApiResponse<Tool>>(this.API_URL, toolData);
  }

  updateTool(id: string, toolData: Partial<Tool> & { latitud?: number; longitud?: number }): Observable<ApiResponse<Tool>> {
    return this.http.put<ApiResponse<Tool>>(`${this.API_URL}/${id}`, toolData);
  }

  deleteTool(id: string): Observable<ApiResponse<void>> {
    return this.http.delete<ApiResponse<void>>(`${this.API_URL}/${id}`);
  }
}

