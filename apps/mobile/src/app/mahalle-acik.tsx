import { DEFAULT_CONFIG } from '@streetborn/economy';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { useGame } from '../game/store.ts';
import { listNearOpenMahalle, listOpenMahalle, type OpenMahalle } from '../net/api.ts';
import { konumAl } from '../net/konum.ts';
import { colors } from '../theme.ts';
import { Emblem } from '../ui/emblem.tsx';
import { Icon } from '../ui/Icon.tsx';
import { buzz, Ghost, T } from '../ui/kit.tsx';
import { mahalleError, Shell } from '../ui/mahalle.tsx';
import { Enter, Skeleton } from '../ui/motion.tsx';
import { Amount, Ico, Tile } from '../ui/sade.tsx';
import { EmptyState, ErrorState, SkeletonList } from '../ui/states.tsx';
import { t } from '../i18n/index.ts';

const MAX_UYE = DEFAULT_CONFIG.mahalle.maxMembers;

// "Açık mahalle bul": the location prompt comes up as the screen opens. With it the
// open mahalleler around come first with their distance; without it, the newest open ones.
// Only a cell of about a kilometre goes to the server, and it is not stored there.
type Near = OpenMahalle[] | 'asking' | 'off';

export default function MahalleAcik() {
  const joinMahalle = useGame(s => s.joinMahalle);
  const [list, setList] = useState<OpenMahalle[] | null>(null);
  const [near, setNear] = useState<Near>('asking');
  const [joining, setJoining] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const reload = useCallback(async () => {
    setError(null);
    try { const l = await listOpenMahalle(); if (live.current) setList(l); }
    catch (e) { if (live.current) { setList([]); setError(mahalleError(e)); } }
  }, []);
  const findNear = useCallback(async () => {
    setNear('asking');
    const k = await konumAl();
    if (!live.current) return;
    if (!k.ok) { setNear('off'); return; }
    try { const l = await listNearOpenMahalle(k.konum.lat, k.konum.lng); if (live.current) setNear(l); }
    catch { if (live.current) setNear('off'); }
  }, []);
  useEffect(() => { void reload(); void findNear(); }, [reload, findNear]);
  const refresh = useCallback(() => Promise.all([reload(), findNear()]).then(() => {}), [reload, findNear]);

  const nearIds = new Set(Array.isArray(near) ? near.map(m => m.id) : []);
  const others = list?.filter(m => !nearIds.has(m.id)) ?? null;
  const nothing = list?.length === 0 && near !== 'asking' && !(Array.isArray(near) && near.length > 0);

  async function join(id: string) {
    if (joining) return;
    buzz();
    setJoining(id); setError(null);
    try { await joinMahalle({ id }); } catch (e) { setError(mahalleError(e)); setJoining(null); }
  }

  const row = (m: OpenMahalle, i: number) => (
    <Enter key={m.id} i={i}>
      <Tile
        row label={`${t('mahalle.open.join')}: ${m.name}, ${t('mahalle.open.members', { n: m.memberCount })}${m.km ? `, ${t('mahalle.open.km', { n: m.km })}` : ''}`}
        disabled={joining !== null} onPress={() => void join(m.id)} style={{ opacity: joining && joining !== m.id ? 0.5 : 1 }}
      >
        <Emblem shape={m.emblem} color={m.color} name={m.name} size={48} />
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <T w={600} size={17} numberOfLines={1}>{m.name}</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Amount icon="oyuncu" size={18} textSize={13} color={colors.g200}>{m.memberCount} / {MAX_UYE}</Amount>
            {m.km !== undefined && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0, flexShrink: 1 }}>
                <Icon name="pin" size={14} color={colors.l500} />
                <T w={600} size={13} color={colors.l500} numberOfLines={1}>{t('mahalle.open.km', { n: m.km })}{m.ilce ? ` · ${m.ilce}` : ''}</T>
              </View>
            )}
          </View>
        </View>
        {joining === m.id ? <ActivityIndicator color={colors.l600} /> : (
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.l600, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="plus" size={22} color={colors.ink} />
          </View>
        )}
      </Tile>
    </Enter>
  );

  return (
    <Shell
      title={t('mahalle.open.title')} onRefresh={list?.length || Array.isArray(near) ? refresh : undefined}
      footer={nothing && !error ? undefined : <Ghost onPress={() => router.replace('/mahalle-kur')}>{t('mahalle.open.create')}</Ghost>}
    >
      {/* A failed join keeps the list; a failed load replaces it with a retry. */}
      {error && !!list?.length && <T w={500} size={14} color={colors.bad} accessibilityLiveRegion="polite">{error}</T>}
      {error && list?.length === 0 && <ErrorState text={error} onRetry={reload} />}

      {near === 'asking' && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 }} accessibilityLiveRegion="polite">
          <ActivityIndicator color={colors.l600} />
          <T w={500} size={14} color={colors.g200}>{t('mahalle.open.asking')}</T>
        </View>
      )}
      {near === 'off' && (
        <Tile row label={t('mahalle.open.konumOff')} onPress={() => void findNear()} style={{ minHeight: 64 }}>
          <Ico name="mahalleBul" size={40} />
          <T w={600} size={15} style={{ flex: 1 }}>{t('mahalle.open.konumOff')}</T>
          <T w={600} size={14} color={colors.l500}>{t('mahalle.open.konumRetry')}</T>
        </Tile>
      )}
      {Array.isArray(near) && near.length > 0 && (
        <View style={{ gap: 12 }}>
          <T w={600} size={15} color={colors.g200}>{t('mahalle.open.near')}</T>
          {near.map(row)}
        </View>
      )}
      {Array.isArray(near) && near.length === 0 && !!others?.length && (
        <T w={500} size={14} color={colors.g200}>{t('mahalle.open.noNear')}</T>
      )}

      {list === null && <SkeletonList n={4}>{() => <Skeleton height={72} radius={22} />}</SkeletonList>}
      {nothing && !error && (
        <EmptyState icon="mahalleBul" text={t('mahalle.open.empty')} action={{ label: t('mahalle.open.create'), onPress: () => router.replace('/mahalle-kur') }} primary />
      )}
      {!!others?.length && (
        <View style={{ gap: 12 }}>
          {Array.isArray(near) && near.length > 0 && <T w={600} size={15} color={colors.g200}>{t('mahalle.open.others')}</T>}
          {others.map((m, i) => row(m, i + 1))}
        </View>
      )}
    </Shell>
  );
}
