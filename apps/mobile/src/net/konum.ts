import { ILLER, konumHucre } from '@streetborn/economy';
import * as Location from 'expo-location';
import { Platform } from 'react-native';

// The device's location, asked once when the captain places the mahalle with it. Only a
// cell of about a kilometre leaves this file: the reading is rounded here, before anything
// is kept in state or sent. Nothing runs in the background and nothing is watched.

export interface Konum {
  lat: number;
  lng: number;
  /** The province and district the device names for the place, when they are on our list. */
  il: number | null;
  ilce: string | null;
}

export type KonumSonuc = { ok: true; konum: Konum } | { ok: false; reason: 'denied' | 'off' | 'failed' };

// "İstanbul" and "Istanbul" are the same place: the device answers in its own language.
const plain = (s: string) => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

/** The listed province and district among the names a reverse geocode gave. */
export function yerBul(names: readonly (string | null | undefined)[]): { il: number | null; ilce: string | null } {
  const given = names.filter((n): n is string => !!n).map(plain);
  const il = ILLER.find((x) => given.includes(plain(x.ad)));
  if (!il) return { il: null, ilce: null };
  // A central district often carries the province's own name ("Merkez" on our list).
  const ilce = il.ilceler.find((d) => given.includes(plain(d)) && plain(d) !== plain(il.ad))
    ?? il.ilceler.find((d) => given.includes(plain(d))) ?? null;
  return { il: il.plaka, ilce };
}

export async function konumAl(): Promise<KonumSonuc> {
  try {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return { ok: false, reason: 'denied' };
    if (Platform.OS !== 'web' && !(await Location.hasServicesEnabledAsync())) return { ok: false, reason: 'off' };
    const at = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
    const cell = konumHucre(at.coords.latitude, at.coords.longitude);
    if (!cell) return { ok: false, reason: 'failed' };
    let place: { il: number | null; ilce: string | null } = { il: null, ilce: null };
    if (Platform.OS !== 'web') {
      // Naming the place is a convenience: without it the captain picks from the list.
      try {
        const [a] = await Location.reverseGeocodeAsync({ latitude: cell.lat, longitude: cell.lng });
        if (a) place = yerBul([a.region, a.subregion, a.city, a.district]);
      } catch (e) {
        console.warn('Could not name the location', e);
      }
    }
    return { ok: true, konum: { ...cell, ...place } };
  } catch (e) {
    console.warn('Could not read the location', e);
    return { ok: false, reason: 'failed' };
  }
}
