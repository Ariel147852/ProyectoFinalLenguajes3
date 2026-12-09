import { User } from './user.model';

export type ToolCategory = string;

export interface Tool {
  _id: string;
  propietarioId: User | string;
  nombre: string;
  descripcion: string;
  categoria: ToolCategory;
  estadoFisico: 'excelente' | 'bueno' | 'regular';
  imagenes: string[];
  ubicacion: {
    type: 'Point';
    coordinates: [number, number]; // [longitud, latitud]
  };
  direccionZona: string;
  activa: boolean;
  reservadaHoy?: boolean;
  distanceKm?: number;
  maxDiasPrestamo: number;
  createdAt?: string;
  updatedAt?: string;
}

