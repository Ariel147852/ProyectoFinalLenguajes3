import { isDevMode } from '@angular/core';

export const API_ORIGIN = isDevMode() ? '' : `http://${window.location.hostname}:5000`;
export const API_BASE_URL = `${API_ORIGIN}/api/v1`;
