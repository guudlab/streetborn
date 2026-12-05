import Constants from 'expo-constants';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import MapView, { Marker, type MapStyleElement, type Region } from 'react-native-maps';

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

const located = (m: HaritaMahalle): m is HaritaMahalle & { lat: number; lng: number } => typeof m.lat === 'number' && typeof m.lng === 'number';

export function RealMap({ self, center, list, selected, onPick }: RealMapProps) {
  const map = useRef<MapView>(null);
  const [seen, setSeen] = useState<HaritaMahalle[]>([]);
  // Markers are drawn once and kept as bitmaps; they redraw for a moment when the set or the selection changes.
  const [drawing, setDrawing] = useState(true);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const home: Region = useMemo(() => ({ latitude: center.lat, longitude: center.lng, ...OPEN }), [center.lat, center.lng]);

  // What the screen loaded comes first; the map's own finds follow, without repeats.
  const pins = useMemo(() => {
    const ids = new Set(list.map(m => m.id));
    return [...list, ...seen.filter(m => !ids.has(m.id))].filter(located);
  }, [list, seen]);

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
      >
        {pins.map(m => {
          const on = selected === m.id;
          const won = m.record[0] > 0;
          const label = t('cevre.pinA11y', { name: m.name, level: m.level }) + (m.bot ? t('lig.botA11y') : '') + (won ? t('cevre.wonA11y') : '');
          return (
            <Marker
              key={m.id} coordinate={spot(m.id, m.lat, m.lng)} anchor={{ x: 0.5, y: 0.3 }} tracksViewChanges={drawing}
              accessibilityLabel={label} onPress={() => { buzz('select'); onPick(m); }}
            >
              <View style={{ width: 132, alignItems: 'center', gap: 4, paddingTop: 6 }}>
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
          <View style={{ width: 132, alignItems: 'center', gap: 2 }}>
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
