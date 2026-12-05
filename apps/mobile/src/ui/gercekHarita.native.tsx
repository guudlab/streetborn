import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Location from 'expo-location';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import MapView, { Marker, type MapStyleElement, type MarkerPressEvent, type MarkerSelectEvent, type Region } from 'react-native-maps';

import { t } from '../i18n/index.ts';
import { loadHaritaAlan, type HaritaMahalle } from '../net/api.ts';
import { colors, radius } from '../theme.ts';
import { MAP_RATIO } from './cevre.tsx';
import { Emblem } from './emblem.tsx';
import type { RealMapProps } from './gercekHarita.tsx';
import { Icon } from './Icon.tsx';
import { buzz, T } from './kit.tsx';
import { PressableScale } from './motion.tsx';

// The real map of the "near" scope: Apple Maps on iOS, Google Maps on Android (only when
// the build carries a key; see app.config.js). It opens on our mahalle and can be panned
// and zoomed out as far as the world: whatever comes into view is asked from the server,
// which answers with cells of about a kilometre, never an address.

export const REAL_MAP = Platform.OS === 'ios' || Constants.expoConfig?.extra?.androidMaps === true;

// Google Maps has no dark mode of its own; Apple Maps takes `userInterfaceStyle`.
const DARK: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#151515' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8a8a8a' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0d0d0d' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#242424' }] },
  { featureType: 'road', elementType: 'labels', stylers: [{ visibility: 'simplified' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0f1c26' }] },
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#171a15' }] },
];

// About 13 km top to bottom: the near radius fits with room to spare.
const OPEN = { latitudeDelta: 0.12, longitudeDelta: 0.12 };
/** Pins kept as the map moves; past this the farthest loaded ones are dropped. */
const KEEP = 120;
const LABEL = { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, backgroundColor: 'rgba(13,13,13,.86)' } as const;

/** Mahalleler of one cell would sit on top of each other: each gets its own spot inside it. */
function spot(id: string, lat: number, lng: number) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  const a = ((h & 0xff) / 255 - 0.5) * 0.006;
  const b = (((h >> 8) & 0xff) / 255 - 0.5) * 0.006;
  return { latitude: lat + a, longitude: lng + b };
}

// Bot mahalleler have no real place: the server only draws one a few kilometres away, which
// by a coast is often the sea. Here each bot is moved to a spot the device's geocoder
// knows as land (it names a street or a postcode there), tried in a fixed order so the bot
// stays put; the answer is remembered. A bot with no such spot stays off the real map.

type Spot = { lat: number; lng: number };

function hash(text: string) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return h >>> 0;
}

/** Places to try for a bot: where the server put it, then four more around us, 1 to 4 km away. */
function candidates(key: string, first: Spot, center: Spot): Spot[] {
  const h = hash(key);
  const cos = Math.max(0.2, Math.cos((center.lat * Math.PI) / 180));
  const more = [0, 1, 2, 3].map(i => {
    const angle = (((h % 360) + i * 137) % 360) * (Math.PI / 180);
    const km = 1 + (((h >>> 9) + i) % 4);
    return { lat: center.lat + (km * Math.sin(angle)) / 110.57, lng: center.lng + (km * Math.cos(angle)) / (111.32 * cos) };
  });
  return [first, ...more];
}

async function onLand(at: Spot): Promise<boolean> {
  const [a] = await Location.reverseGeocodeAsync({ latitude: at.lat, longitude: at.lng });
  return !!a && !!(a.street || a.postalCode || a.streetNumber);
}

/**
 * A land spot for each bot, from the cache or the geocoder. When the geocoder cannot be
 * asked at all (no service, no permission on Android) the bots keep close to our own
 * mahalle, which is where its captain stood.
 */
async function botSpots(selfId: string, center: Spot, bots: (HaritaMahalle & Spot)[]): Promise<Record<string, Spot | null>> {
  const store = `harita.botyer.v1:${selfId}:${center.lat}:${center.lng}`;
  let known: Record<string, Spot | null> = {};
  try { known = JSON.parse((await AsyncStorage.getItem(store)) ?? '{}') as Record<string, Spot | null>; } catch { known = {}; }
  let asked = false;
  for (const b of bots) {
    if (b.id in known) continue;
    try {
      let found: Spot | null = null;
      for (const c of candidates(b.id, { lat: b.lat, lng: b.lng }, center)) {
        if (await onLand(c)) { found = c; break; }
      }
      known[b.id] = found;
      asked = true;
    } catch (e) {
      console.warn('Could not check the land for a bot', e);
      const angle = (hash(b.id) % 360) * (Math.PI / 180);
      return Object.fromEntries(bots.map((x, i) => [x.id, known[x.id] ?? { lat: center.lat + 0.004 * Math.sin(angle + i * 1.3), lng: center.lng + 0.005 * Math.cos(angle + i * 1.3) }]));
    }
  }
  if (asked) AsyncStorage.setItem(store, JSON.stringify(known)).catch(() => {});
  return known;
}

/** Whole kilometres east and north of the centre, as the mahalle card wants them. */
function offsets(at: Spot, center: Spot) {
  return {
    dx: Math.round((at.lng - center.lng) * 111.32 * Math.cos((center.lat * Math.PI) / 180)),
    dy: Math.round((at.lat - center.lat) * 110.57),
  };
}

const located = (m: HaritaMahalle): m is HaritaMahalle & { lat: number; lng: number } => typeof m.lat === 'number' && typeof m.lng === 'number';

export function RealMap({ self, center: at, list, selected, onPick }: RealMapProps) {
  // The screen hands a new object each time it draws; the cell itself seldom changes.
  const center = useMemo(() => ({ lat: at.lat, lng: at.lng }), [at.lat, at.lng]);
  const map = useRef<MapView>(null);
  const [seen, setSeen] = useState<HaritaMahalle[]>([]);
  // Markers are drawn once and kept as bitmaps; they redraw for a moment when the set or the selection changes.
  const [drawing, setDrawing] = useState(true);
  // Where the bots stand on land; null until the device has been asked.
  const [land, setLand] = useState<Record<string, Spot | null> | null>(null);
  // Apple Maps keeps a tapped marker selected and then ignores a second tap on it: markers
  // are made anew each time the sheet closes.
  const [round, setRound] = useState(0);
  const tapped = useRef(0);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const home: Region = useMemo(() => ({ latitude: center.lat, longitude: center.lng, ...OPEN }), [center.lat, center.lng]);

  // What the screen loaded comes first; the map's own finds follow, without repeats.
  const pins = useMemo(() => {
    const ids = new Set(list.map(m => m.id));
    return [...list, ...seen.filter(m => !ids.has(m.id))].filter(located).flatMap(m => {
      if (!m.bot) return [m];
      const at = land?.[m.id];
      return at ? [{ ...m, ...at, ...offsets(at, center) }] : [];
    });
  }, [list, seen, land, center]);

  useEffect(() => {
    let live = true;
    const bots = list.filter(located).filter(m => m.bot);
    if (bots.length === 0) { setLand({}); return; }
    void botSpots(self.id, center, bots).then(r => { if (live) setLand(r); });
    return () => { live = false; };
  }, [self.id, center, list]);

  useEffect(() => { if (selected === null || selected === undefined) setRound(n => n + 1); }, [selected]);

  // A tap reaches us as a press, a select, or both, depending on the platform and on whether
  // the marker draws its own view: whichever comes first opens the card, once.
  const pickId = useCallback((id: string | undefined) => {
    const m = pins.find(x => x.id === id);
    const now = Date.now();
    if (!m || now - tapped.current < 400) return;
    tapped.current = now;
    buzz('select');
    onPick(m);
  }, [pins, onPick]);
  const onMarker = useCallback((e: MarkerPressEvent | MarkerSelectEvent) => pickId(e.nativeEvent.id), [pickId]);

  useEffect(() => {
    setDrawing(true);
    const id = setTimeout(() => setDrawing(false), 800);
    return () => clearTimeout(id);
  }, [pins, selected]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const look = useCallback((r: Region) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const mine = ++seq.current;
      const box = {
        south: Math.max(-90, r.latitude - r.latitudeDelta / 2), north: Math.min(90, r.latitude + r.latitudeDelta / 2),
        west: Math.max(-180, r.longitude - r.longitudeDelta / 2), east: Math.min(180, r.longitude + r.longitudeDelta / 2),
      };
      if (!(box.south < box.north && box.west < box.east)) return;
      try {
        const { list: found } = await loadHaritaAlan(box);
        if (mine !== seq.current) return;
        setSeen(old => {
          const ids = new Set(found.map(m => m.id));
          return [...found, ...old.filter(m => !ids.has(m.id))].slice(0, KEEP);
        });
      } catch (e) {
        // The pins already on the map stay; the next move asks again.
        console.warn('Could not load the map area', e);
      }
    }, 350);
  }, []);

  return (
    <View style={{ aspectRatio: 1 / MAP_RATIO, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.ink, borderWidth: 1, borderColor: colors.line }}>
      <MapView
        ref={map} style={{ flex: 1 }} initialRegion={home} onRegionChangeComplete={look}
        userInterfaceStyle="dark" customMapStyle={DARK}
        showsPointsOfInterests={false} showsCompass={false} showsTraffic={false} showsIndoors={false} showsBuildings={false}
        pitchEnabled={false} rotateEnabled={false} toolbarEnabled={false} moveOnMarkerPress={false}
        onMarkerPress={onMarker} onMarkerSelect={onMarker}
      >
        {pins.map(m => {
          const on = selected === m.id;
          const won = m.record[0] > 0;
          const label = t('cevre.pinA11y', { name: m.name, level: m.level }) + (m.bot ? t('lig.botA11y') : '') + (won ? t('cevre.wonA11y') : '');
          return (
            <Marker
              key={`${m.id}:${round}`} identifier={m.id} coordinate={m.bot ? { latitude: m.lat, longitude: m.lng } : spot(m.id, m.lat, m.lng)}
              anchor={{ x: 0.5, y: 0.3 }} tracksViewChanges={drawing} zIndex={on ? 5 : 1}
              accessibilityLabel={label} onPress={() => pickId(m.id)} onSelect={() => pickId(m.id)}
            >
              {/* The view takes no touches itself, or it would swallow the tap meant for the marker. */}
              <View pointerEvents="none" style={{ width: 132, alignItems: 'center', gap: 4, paddingTop: 6 }}>
                <View>
                  <Emblem shape={m.emblem} color={m.color} name={m.name} size={40} />
                  {won && (
                    <View style={{ position: 'absolute', top: -4, right: -6, width: 18, height: 18, borderRadius: 9, backgroundColor: colors.l600, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.ink }}>
                      <Icon name="check" size={10} color={colors.ink} />
                    </View>
                  )}
                </View>
                <View style={[LABEL, on && { backgroundColor: colors.g100 }]}>
                  <T w={600} size={12} color={on ? colors.ink : colors.g100} numberOfLines={1} style={{ maxWidth: 112 }}>{m.name}</T>
                </View>
              </View>
            </Marker>
          );
        })}
        <Marker
          coordinate={{ latitude: center.lat, longitude: center.lng }} anchor={{ x: 0.5, y: 0.4 }} tracksViewChanges={drawing} tappable={false} zIndex={10}
          accessibilityLabel={t('cevre.selfA11y', { name: self.name })}
        >
          <View pointerEvents="none" style={{ width: 132, alignItems: 'center', gap: 2 }}>
            {/* The one lime mark on the map: where we are. */}
            <View style={{ width: 68, height: 68, borderRadius: 34, borderWidth: 1.5, borderColor: colors.l600, backgroundColor: 'rgba(207,253,92,.12)', alignItems: 'center', justifyContent: 'center' }}>
              <Emblem shape={self.emblem} color={self.color} name={self.name} size={48} />
            </View>
            <View style={LABEL}>
              <T w={600} size={12} color={colors.l500} numberOfLines={1} style={{ maxWidth: 112 }}>{self.name}</T>
            </View>
          </View>
        </Marker>
      </MapView>
      <PressableScale
        accessibilityRole="button" accessibilityLabel={t('cevre.map.home')} hitSlop={6}
        onPress={() => { buzz('select'); map.current?.animateToRegion(home, 350); }}
        style={{ position: 'absolute', right: 12, bottom: 12, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(13,13,13,.86)', borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="pin" size={20} color={colors.l600} />
      </PressableScale>
    </View>
  );
}
