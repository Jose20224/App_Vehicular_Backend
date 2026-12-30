import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { locate } from './location';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn() },
}));
vi.mock('@capacitor/geolocation', () => ({
  Geolocation: { getCurrentPosition: vi.fn() },
}));

describe('locate', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('usa el plugin nativo en Android/iOS y devuelve latitud y longitud', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Geolocation.getCurrentPosition).mockResolvedValue({
      coords: { latitude: 12.1364, longitude: -86.2514 },
      timestamp: Date.now(),
    } as Awaited<ReturnType<typeof Geolocation.getCurrentPosition>>);

    await expect(locate()).resolves.toEqual({ lat: 12.1364, lng: -86.2514 });
    expect(Geolocation.getCurrentPosition).toHaveBeenCalledWith({
      enableHighAccuracy: true,
      timeout: 15000,
    });
  });

  it('usa la geolocalización del navegador cuando corre en web', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    const getCurrentPosition = vi.fn((success: PositionCallback) => {
      success({
        coords: { latitude: 12.1149, longitude: -86.2362 },
        timestamp: Date.now(),
      } as GeolocationPosition);
    });
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });

    await expect(locate()).resolves.toEqual({ lat: 12.1149, lng: -86.2362 });
    expect(getCurrentPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  });

  it('expone un error claro cuando el navegador deniega o no obtiene ubicación', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    const getCurrentPosition = vi.fn((_success: PositionCallback, failure: PositionErrorCallback) => {
      failure({ code: 1, message: 'permission denied' } as GeolocationPositionError);
    });
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });

    await expect(locate()).rejects.toThrow(
      'No pudimos obtener tu ubicación. Revisa el permiso de ubicación.',
    );
  });
});
