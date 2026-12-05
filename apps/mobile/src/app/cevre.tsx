import { haritaKm, type HaritaScope } from '@streetborn/economy';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { useGame } from '../game/store.ts';
import { t, type Key } from '../i18n/index.ts';
import { ApiError, loadHarita, loadKadro, openMeydan, type Harita, type HaritaKadro, type HaritaMahalle } from '../net/api.ts';
import { colors, radius } from '../theme.ts';
import { MapCanvas, MeydanRow, scopeLabel, Segmented, yerText } from '../ui/cevre.tsx';
import { Emblem } from '../ui/emblem.tsx';
import { REAL_MAP, RealMap } from '../ui/gercekHarita';
import { Icon } from '../ui/Icon.tsx';
import { buzz, Cta, Ghost, H3, T } from '../ui/kit.tsx';
import { BotTag } from '../ui/mahalle-mac.tsx';
import { Shell } from '../ui/mahalle.tsx';
import { PressableScale, Skeleton } from '../ui/motion.tsx';
import { closeSheet, openSheet, toast, useOverlay } from '../ui/overlay.tsx';
import { EmptyState, ErrorState } from '../ui/states.tsx';

// "Çevre": the mahalleler around ours. One job: pick a mahalle and challenge it. The map
// shows the ones nearby when the captain placed the mahalle with a location, then the
// district the captain chose, then the province, then everyone.

const ERRORS = ['too_many', 'busy', 'recent', 'not_found', 'no_place'];

export default function Cevre() {
  const mahalle = useGame(s => s.mahalle);
  const blocked = useGame(s => s.blocked);
  const [data, setData] = useState<Harita | null>(null);
  const [failed, setFailed] = useState(false);
  const [scope, setScope] = useState<HaritaScope | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const seq = useRef(0);
  const hadKonum = useRef<boolean | null>(null);
  // The chosen pin stays marked only while its sheet is open (also when it is swiped away).
  const sheetOpen = useOverlay(s => s.sheet !== null);
  useEffect(() => { if (!sheetOpen) setSelected(null); }, [sheetOpen]);

  const load = useCallback(async (next?: HaritaScope) => {
    const mine = ++seq.current;
    try {
      const r = await loadHarita(next);
      if (mine !== seq.current) return;
      // The captain just placed the mahalle with a location: come back to the near map.
      const gained = hadKonum.current === false && r.mahalle.konum && r.scope !== 'yakin';
      hadKonum.current = r.mahalle.konum;
      if (gained) { void load('yakin'); return; }
      setData(r); setScope(r.scope); setFailed(false);
      useGame.setState({ meydanlar: r.meydan });
    } catch (e) {
      if (mine !== seq.current) return;
      console.warn('Could not load the map', e);
      setFailed(true);
    }
  }, []);
  // Coming back from a challenge or from the place picker shows the new state.
  useFocusEffect(useCallback(() => { void load(scope ?? undefined); }, [load, scope]));

  if (!mahalle) return null;
  const me = data?.mahalle;
  const meydan = data?.meydan;
  const rows = meydan ? [meydan.giden, meydan.gelen].filter(m => !!m) : [];
  // One challenge a day, one open at a time: why the button is off, in a few words.
  const ownBlock: Key | null = meydan?.giden?.status === 'open' ? 'cevre.off.open' : meydan?.openedToday ? 'cevre.off.today' : null;

  function pick(m: HaritaMahalle) {
    setSelected(m.id);
    openSheet(<MahalleSheet m={m} ownBlock={ownBlock} blocked={blocked} onDone={() => { setSelected(null); void load(scope ?? undefined); }} />);
  }

  return (
    <Shell
      title={t('cevre.title')} onRefresh={() => load(scope ?? undefined)}
      right={me?.captain && me.il !== null ? (
        <PressableScale accessibilityRole="button" accessibilityLabel={t('yer.title')} hitSlop={6} onPress={() => { buzz(); router.push('/mahalle-yer'); }}
          style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="gear" size={22} color={colors.g100} />
        </PressableScale>
      ) : undefined}
    >
      {failed && !data ? <ErrorState onRetry={() => load(scope ?? undefined)} />
        : !data || !me ? (
          <View style={{ gap: 16 }}>
            <Skeleton height={44} radius={22} />
            <Skeleton height={420} radius={radius.lg} />
          </View>
        ) : me.il === null || me.ilce === null ? (
          me.captain
            ? <EmptyState icon="mahalleBul" text={t('cevre.empty.captain')} primary action={{ label: t('yer.cta'), onPress: () => router.push('/mahalle-yer') }} />
            : <EmptyState icon="mahalleBul" text={t('cevre.empty.member')} />
        ) : (
          <View style={{ gap: 16 }}>
            {data.scopes.length > 1 && scope && (
              <Segmented
                value={scope} onChange={(v) => { setScope(v); setSelected(null); void load(v); }}
                options={data.scopes.map(s => ({ value: s, label: scopeLabel(s, me.il!, me.ilce!) }))}
              />
            )}
            {/* Near, on a phone: the real map, which can be zoomed out to every mahalle. Elsewhere the drawn one. */}
            {REAL_MAP && scope === 'yakin' && me.lat !== null && me.lng !== null
              ? <RealMap self={mahalle} center={{ lat: me.lat, lng: me.lng }} list={data.list} selected={selected} onPick={pick} />
              : <MapCanvas self={mahalle} list={data.list} selected={selected} onPick={pick} />}
            {!me.konum && me.captain && (
              <PressableScale
                to={0.99} accessibilityRole="button" accessibilityLabel={t('cevre.konum.cta')} onPress={() => { buzz(); router.push('/mahalle-yer'); }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 16, paddingVertical: 12, borderRadius: radius.card, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line }}
              >
                <Icon name="pin" size={22} color={colors.l600} />
                <View style={{ flex: 1, gap: 2 }}>
                  <T w={600} size={15}>{t('cevre.konum.cta')}</T>
                  <T w={500} size={13} color={colors.g300} style={{ lineHeight: 18 }}>{t('cevre.konum.note')}</T>
                </View>
                <Icon name="chev" size={18} color={colors.g300} />
              </PressableScale>
            )}
            {me.gizli && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="lock" size={16} color={colors.g300} />
                <T w={500} size={13} color={colors.g300} style={{ flex: 1 }}>{t('cevre.hidden')}</T>
              </View>
            )}
            {rows.length > 0 && <View style={{ gap: 8 }}>{rows.map(m => <MeydanRow key={m!.id} m={m!} mahalleId={me.id} />)}</View>}
          </View>
        )}
    </Shell>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View accessible accessibilityLabel={`${label} ${value}`} style={{ flex: 1, alignItems: 'center', gap: 2, paddingVertical: 12, borderRadius: radius.md, backgroundColor: colors.s2 }}>
      <T w={600} size={18} style={{ fontVariant: ['tabular-nums'] }}>{value}</T>
      <T w={500} size={12} color={colors.g300}>{label}</T>
    </View>
  );
}

/** A mahalle on the map: who they are, how we stand against them, and the one button. */
function MahalleSheet({ m, ownBlock, blocked, onDone }: { m: HaritaMahalle; ownBlock: Key | null; blocked: string[]; onDone(): void }) {
  const [busy, setBusy] = useState(false);
  const [kadro, setKadro] = useState<HaritaKadro | 'loading' | 'failed' | null>(null);
  const off: Key | null = ownBlock ?? (m.busy ? 'cevre.off.busy' : m.recent ? 'cevre.off.recent' : null);
  const [w, d, l] = m.record;
  const km = m.dx !== undefined && m.dy !== undefined ? t('cevre.km', { n: haritaKm(m.dx, m.dy) }) : '';
  const place = m.bot ? '' : [yerText(m.il, m.ilce), km].filter(Boolean).join(' · ');

  async function challenge() {
    if (busy) return;
    setBusy(true);
    try {
      const r = await openMeydan(m.bot ? { bot: m.id } : { id: m.id });
      buzz('success');
      closeSheet();
      onDone();
      router.push({ pathname: '/meydan', params: { id: r.id } });
    } catch (e) {
      setBusy(false);
      const code = e instanceof ApiError ? e.code : '';
      toast(t(`cevre.err.${ERRORS.includes(code) ? code : 'generic'}` as Key), 'error');
      if (ERRORS.includes(code)) { closeSheet(); onDone(); }
    }
  }

  async function showKadro() {
    setKadro('loading');
    try { setKadro(await loadKadro(m.id)); } catch { setKadro('failed'); }
  }

  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Emblem shape={m.emblem} color={m.color} name={m.name} size={56} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <H3 numberOfLines={1} style={{ flexShrink: 1 }}>{m.name}</H3>
            {m.bot && <BotTag />}
          </View>
          {place !== '' && <T w={500} size={14} color={colors.g200} numberOfLines={1}>{place}</T>}
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        {m.members !== null && <Stat value={String(m.members)} label={t('cevre.stat.members')} />}
        <Stat value={String(m.level)} label={t('cevre.stat.level')} />
        <Stat value={w + d + l > 0 ? `${w} – ${l}` : '–'} label={t('cevre.stat.record')} />
      </View>

      {kadro && kadro !== 'loading' && kadro !== 'failed' && (
        <View style={{ borderRadius: radius.md, backgroundColor: colors.s2, overflow: 'hidden' }}>
          {kadro.members.filter(p => !blocked.includes(p.playerId)).map((p, i) => (
            <View key={p.playerId}>
              {i > 0 && <View style={{ height: 1, backgroundColor: colors.line, marginLeft: 12 }} />}
              <PressableScale
                accessibilityRole="button" accessibilityLabel={t('player.open', { name: p.nick ?? '' })}
                onPress={() => { buzz(); closeSheet(); router.push({ pathname: '/oyuncu', params: { id: p.playerId } }); }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12 }}
              >
                <T w={600} size={15} numberOfLines={1} style={{ flex: 1 }}>{p.nick ?? t('mahalle.home.newPlayer')}</T>
                {p.captain && <Icon name="star" size={14} color={colors.g200} label={t('mahalle.home.captain')} />}
                <T w={500} size={13} color={colors.g300}>{t('mahalle.home.level', { n: p.level })}</T>
                <Icon name="chev" size={16} color={colors.g300} />
              </PressableScale>
            </View>
          ))}
          {kadro.members.length === 0 && <T w={500} size={14} color={colors.g200} style={{ padding: 12 }}>{t('cevre.kadro.none')}</T>}
        </View>
      )}
      {kadro === 'failed' && <T w={500} size={14} color={colors.bad} accessibilityLiveRegion="polite">{t('common.loadFailed')}</T>}

      <View style={{ gap: 8 }}>
        <Cta onPress={() => void challenge()} busy={busy} off={!!off} disabled={!!off}>{t('cevre.challenge')}</Cta>
        {off
          ? <T w={500} size={13} color={colors.g200} style={{ textAlign: 'center' }} accessibilityLiveRegion="polite">{t(off)}</T>
          : <T w={500} size={13} color={colors.g300} style={{ textAlign: 'center' }}>{t('cevre.challengeNote')}</T>}
      </View>
      {!m.bot && !kadro && <Ghost onPress={() => void showKadro()}>{t('cevre.kadro')}</Ghost>}
      {kadro === 'loading' && <Ghost busy onPress={() => {}}>{t('cevre.kadro')}</Ghost>}
    </>
  );
}
