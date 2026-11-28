import { DEFAULT_CONFIG } from '@streetborn/economy';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { useGame } from '../game/store.ts';
import { t } from '../i18n/index.ts';
import type { Meydan, MeydanSide } from '../net/api.ts';
import { colors, radius } from '../theme.ts';
import { leftText, meydanView } from '../ui/cevre.tsx';
import { Emblem } from '../ui/emblem.tsx';
import { openEnergySheet } from '../ui/energy.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Caps, Cta, T, useNow } from '../ui/kit.tsx';
import { BotTag } from '../ui/mahalle-mac.tsx';
import { Shell } from '../ui/mahalle.tsx';
import { Skeleton } from '../ui/motion.tsx';
import { toast } from '../ui/overlay.tsx';
import { Bubble, Ico } from '../ui/sade.tsx';
import { EmptyState } from '../ui/states.tsx';

// A challenge from the map: the score in two halves (our matches and theirs), who has
// played, the time left, and the one button: play your match. Opened with `id`, or without
// it for whichever challenge is open.

const SLOTS = 7;

export default function MeydanScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const mahalle = useGame(s => s.mahalle);
  const meydanlar = useGame(s => s.meydanlar);
  const refresh = useGame(s => s.refreshMeydanlar);
  const [loaded, setLoaded] = useState(false);
  useFocusEffect(useCallback(() => { void refresh().then(() => setLoaded(true)); }, [refresh]));
  if (!mahalle) return null;

  const all = [meydanlar?.giden, meydanlar?.gelen].filter((m): m is Meydan => !!m);
  const m = all.find(x => x.id === id) ?? all.find(x => x.status === 'open') ?? all[0] ?? null;

  return (
    <Shell title={t('meydan.title')} onRefresh={refresh}>
      {m ? <Body m={m} mahalleId={mahalle.id} />
        : !loaded && !meydanlar ? <View style={{ gap: 16 }}><Skeleton height={220} radius={radius.lg} /><Skeleton height={56} radius={28} /></View>
        : <EmptyState icon="mahalleBul" text={t('meydan.none')} action={{ label: t('cevre.title'), onPress: () => router.replace('/cevre') }} />}
    </Shell>
  );
}

function Side({ side }: { side: MeydanSide }) {
  return (
    <View style={{ width: 96, alignItems: 'center', gap: 6 }}>
      <Emblem shape={side.emblem} color={side.color} name={side.name} size={52} />
      <T w={600} size={13} numberOfLines={2} style={{ textAlign: 'center', lineHeight: 17 }}>{side.name}</T>
      {side.bot && <BotTag />}
    </View>
  );
}

/** One figure per slot, as on the mahalle match card: who has played so far. */
function Played({ label, n }: { label: string; n: number }) {
  const shown = Math.min(n, SLOTS);
  return (
    <View accessible accessibilityLabel={t('meydan.playedA11y', { label, n: shown, total: SLOTS })} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <T w={500} size={13} color={colors.g200} numberOfLines={1} style={{ flex: 1 }}>{label}</T>
      <View style={{ flexDirection: 'row', gap: 2 }}>
        {Array.from({ length: SLOTS }, (_, i) => <Ico key={i} name={i < shown ? 'oyuncuKosu' : 'oyuncu'} size={26} dim={i >= shown} />)}
      </View>
    </View>
  );
}

function Body({ m, mahalleId }: { m: Meydan; mahalleId: string }) {
  const now = useNow(30_000);
  const energy = useGame(s => s.energy);
  const refresh = useGame(s => s.refreshMeydanlar);
  const [starting, setStarting] = useState(false);
  const v = meydanView(m, mahalleId);
  const left = leftText(m.endsAt, now);
  const open = !v.closed && left !== '';

  async function play() {
    if (starting) return;
    setStarting(true);
    const r = await useGame.getState().startMatch('meydan', m.id);
    setStarting(false);
    if (r === 'no_energy') return openEnergySheet();
    if (r === 'injured') return toast(t('injury.line'), 'error');
    if (r === 'already_played') { void refresh(); return; }
    if (r === 'error') return toast(t('hub.startFailed'), 'error');
    router.push('/mac');
  }

  const line = v.closed ? t(`meydan.line.${v.result}`)
    : m.played ? t('meydan.line.played')
    : v.home ? t('meydan.line.home', { name: v.other.name }) : t('meydan.line.away', { name: v.other.name });

  return (
    <>
      <View style={{ padding: 16, borderRadius: radius.lg, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line, gap: 16 }}>
        <View style={{ alignItems: 'center' }}>
          <Caps color={v.closed && v.result === 'W' ? colors.l500 : colors.g200}>
            {v.closed ? t(`meydan.result.${v.result}`) : left ? t('meydan.left', { time: left }) : t('meydan.closing')}
          </Caps>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <Side side={v.own} />
          <T w={600} size={44} style={{ lineHeight: 52, letterSpacing: -1, fontVariant: ['tabular-nums'] }} accessibilityLabel={t('mahalle.today.scoreA11y', { us: v.us, them: v.them })}>
            {v.us} – {v.them}
          </T>
          <Side side={v.other} />
        </View>
        <View style={{ gap: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.line }}>
          <HalfRow label={t('meydan.half.ours')} a={v.ourHalf[0]} b={v.ourHalf[1]} />
          <HalfRow label={t('meydan.half.theirs')} a={v.theirHalf[0]} b={v.theirHalf[1]} />
        </View>
      </View>

      {!v.closed && (
        <View style={{ padding: 16, borderRadius: radius.lg, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line, gap: 12 }}>
          <Played label={v.own.name} n={v.ourPlayed} />
          <Played label={v.other.name} n={v.other.bot ? 0 : v.theirPlayed} />
          <T w={500} size={12} color={colors.g300} style={{ lineHeight: 17 }}>{t('meydan.how')}</T>
        </View>
      )}

      <Bubble text={line} />

      {open && !m.played && (
        <Cta onPress={() => void play()} busy={starting} accessibilityLabel={t('meydan.playA11y', { energy })}>
          <Ico name="ball" size={28} />
          <T w={600} size={17} color={colors.ink}>{t('meydan.play')}</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: 'rgba(13,13,13,.12)', borderRadius: 12, paddingVertical: 3, paddingLeft: 4, paddingRight: 8 }}>
            <Icon name="bolt" size={16} color={colors.ink} /><T w={600} size={14} color={colors.ink}>1</T>
          </View>
        </Cta>
      )}
      {!v.closed && m.played && (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44 }}>
          <Icon name="check" size={20} color={colors.l600} />
          <T w={600} size={15} color={colors.l600}>{t('meydan.done')}</T>
        </View>
      )}
      {v.closed && v.result === 'W' && m.played && (
        <T w={600} size={15} color={colors.l500} style={{ textAlign: 'center' }}>{t('meydan.respect', { n: DEFAULT_CONFIG.mahalle.meydanRespectWin })}</T>
      )}
    </>
  );
}

function HalfRow({ label, a, b }: { label: string; a: number; b: number }) {
  return (
    <View accessible accessibilityLabel={`${label} ${a} ${b}`} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <T w={500} size={14} color={colors.g200}>{label}</T>
      <T w={600} size={14} style={{ fontVariant: ['tabular-nums'] }}>{a} – {b}</T>
    </View>
  );
}
