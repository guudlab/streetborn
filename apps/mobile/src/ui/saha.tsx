import AsyncStorage from '@react-native-async-storage/async-storage';
import { sahaIncome, sahaLevel, sahaMax, sahaNextCost } from '@streetborn/economy';
import { Image } from 'expo-image';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { sfx } from '../audio/audio.ts';
import { useGame } from '../game/store.ts';
import { lang, t, type Key } from '../i18n/index.ts';
import { ApiError, loadSaha, sahaKoy, type SahaConfigView, type SahaDurum } from '../net/api.ts';
import { colors, radius } from '../theme.ts';
import { Icon } from './Icon.tsx';
import { buzz, Caps, Cta, Ghost, H1, T, Track, useNow } from './kit.tsx';
import { Pop, PressableScale } from './motion.tsx';
import { closeSheet, openSheet, SheetText, toast } from './overlay.tsx';
import { Amount, Segments, Tile } from './sade.tsx';

// Mahalle sahası (Kaan 2026-12-08, option A): the mahalle's shared pitch. Members put coin into
// the kasa; a full kasa builds the next level, which opens a day later. Each level pays every
// member who plays that day's mahalle match. The card sits on the Mahalle screen; the lime
// button lives in its sheet, because the screen's own lime belongs to the match button.

const PICS = [
  require('../../assets/saha/saha-1.webp'),
  require('../../assets/saha/saha-2.webp'),
  require('../../assets/saha/saha-3.webp'),
  require('../../assets/saha/saha-4.webp'),
  require('../../assets/saha/saha-5.webp'),
];
const pic = (level: number) => PICS[Math.max(0, Math.min(PICS.length - 1, level - 1))];
const nameOf = (level: number) => t(`saha.name.${Math.max(1, Math.min(5, level))}` as Key);
const fmt = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'tr' ? '.' : ',');
const SEEN_KEY = 'streetborn.saha.seen.v1';

interface Loaded { saha: SahaDurum; config: SahaConfigView; cheersPerDay: number }

/** A random v4 id for one press, so a retried request pays once. Not game logic. */
function reqId(): string {
  const h = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  h[12] = '4';
  h[16] = ((parseInt(h[16]!, 16) & 3) | 8).toString(16);
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/** What a level gives, as icon rows (coin a match day, a cheer more). */
function Perks({ level, d }: { level: number; d: Loaded }) {
  const coin = sahaIncome(level, d.config);
  return (
    <View style={{ gap: 8 }}>
      {coin > 0 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radius.card, backgroundColor: colors.s2 }}>
          <Amount icon="coin" size={28} textSize={17}>+{coin}</Amount>
          <T w={500} size={14} color={colors.g200} style={{ flex: 1 }}>{t('saha.perk.coin')}</T>
        </View>
      )}
      {level >= d.config.cheerFrom && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radius.card, backgroundColor: colors.s2 }}>
          <View style={{ width: 28, alignItems: 'center' }}><Icon name="star" size={20} color={colors.l600} /></View>
          <T w={600} size={17}>{d.cheersPerDay + d.config.cheerBonus}</T>
          <T w={500} size={14} color={colors.g200} style={{ flex: 1 }}>{t('saha.perk.cheer')}</T>
        </View>
      )}
    </View>
  );
}

function celebrate(level: number, d: Loaded) {
  sfx('unlock');
  buzz('success');
  openSheet(
    <>
      <Pop from={0.7} style={{ alignItems: 'center' }}>
        <Image source={pic(level)} style={{ width: 220, height: 180 }} contentFit="contain" accessibilityIgnoresInvertColors />
      </Pop>
      <H1 style={{ textAlign: 'center' }}>{t('saha.opened', { name: nameOf(level) })}</H1>
      <Perks level={level} d={d} />
      <Cta onPress={closeSheet}>{t('saha.openedOk')}</Cta>
    </>,
  );
}

const ERR: Record<string, Key> = {
  not_real: 'saha.err.not_real', building: 'saha.err.building', max: 'saha.err.max',
  daily_max: 'saha.err.daily_max', no_coin: 'saha.err.no_coin',
};

function GiveSheet({ d, onDone }: { d: Loaded; onDone: (next: Loaded, leveled: boolean) => void }) {
  const coins = useGame(s => s.coins);
  const [chip, setChip] = useState(Math.min(1, d.config.chips.length - 1));
  const [busy, setBusy] = useState(false);
  const level = d.saha.seviye;
  const cost = sahaNextCost(level, d.config) ?? 0;
  const room = Math.max(0, d.config.dailyMax - d.saha.bugun);
  const amount = Math.min(d.config.chips[chip] ?? 0, cost - d.saha.kasa, room);

  async function give() {
    setBusy(true);
    try {
      const r = await sahaKoy(chip, reqId());
      useGame.setState({ coins: r.balance });
      sfx('coin');
      buzz('success');
      const leveled = r.seviye > level;
      const next: Loaded = { ...d, saha: { ...d.saha, seviye: r.seviye, kasa: r.kasa, acilis: r.acilis, bugun: r.bugun } };
      closeSheet();
      onDone(next, leveled);
      if (leveled) {
        openSheet(
          <>
            <Pop from={0.7} style={{ alignItems: 'center' }}>
              <Image source={pic(r.seviye)} style={{ width: 220, height: 180 }} contentFit="contain" accessibilityIgnoresInvertColors />
            </Pop>
            <H1 style={{ textAlign: 'center' }}>{t('saha.building', { name: nameOf(r.seviye) })}</H1>
            <SheetText>{t('saha.buildingText', { h: d.config.buildHours })}</SheetText>
            <Cta onPress={closeSheet}>{t('saha.openedOk')}</Cta>
          </>,
        );
      } else {
        toast(t('saha.given', { n: fmt(r.amount) }), 'success');
      }
    } catch (e) {
      const code = e instanceof ApiError ? e.message : '';
      toast(t(ERR[code] ?? 'mahalle.err.generic'), 'error');
      setBusy(false);
    }
  }

  return (
    <>
      <View style={{ alignItems: 'center' }}>
        <Image source={pic(level + 1)} style={{ width: 200, height: 150 }} contentFit="contain" accessibilityIgnoresInvertColors />
      </View>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <T w={600} size={17} style={{ flex: 1 }}>{nameOf(level + 1)}</T>
          <Amount icon="coin" size={20} textSize={14}>{fmt(d.saha.kasa)} / {fmt(cost)}</Amount>
        </View>
        <Track value={cost ? d.saha.kasa / cost : 0} />
      </View>
      <Perks level={level + 1} d={d} />
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 8 }}>
        {d.config.chips.map((c, i) => (
          <Tile key={c} role="radio" selected={i === chip} onPress={() => setChip(i)} label={t('saha.chipA11y', { n: fmt(c) })} style={{ flex: 1, paddingVertical: 12 }}>
            <Amount icon="coin" size={22} textSize={16}>{fmt(c)}</Amount>
          </Tile>
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <T w={500} size={13} color={colors.g300}>{t('saha.today')}</T>
        <T w={600} size={13} color={colors.g300}>{fmt(d.saha.bugun)} / {fmt(d.config.dailyMax)}</T>
      </View>
      {d.saha.tuglalar.length > 0 && (
        <View style={{ gap: 8 }}>
          <Caps>{t('saha.bricks')}</Caps>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {d.saha.tuglalar.slice(0, 8).map(b => (
              <View key={b.player} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 999, backgroundColor: colors.s2 }}>
                <T w={600} size={13} numberOfLines={1} style={{ maxWidth: 110 }}>{b.nick ?? t('mahalle.home.newPlayer')}</T>
                <T w={500} size={13} color={colors.g300}>{fmt(b.amount)}</T>
              </View>
            ))}
          </View>
        </View>
      )}
      <Cta onPress={() => void give()} busy={busy} disabled={amount <= 0 || coins < amount}>
        {room <= 0 ? t('saha.err.daily_max') : coins < amount ? t('saha.err.no_coin') : t('saha.give', { n: fmt(amount) })}
      </Cta>
      <Ghost onPress={closeSheet}>{t('common.cancel')}</Ghost>
    </>
  );
}

/** The pitch on the Mahalle screen: its picture, what it pays, and the kasa toward the next level. */
export function SahaCard() {
  const mahalleId = useGame(s => s.mahalle?.id);
  const [d, setD] = useState<Loaded | null>(null);
  const now = useNow(60_000);

  const load = useCallback(async () => {
    try {
      const r = await loadSaha();
      setD({ saha: r.saha, config: r.config, cheersPerDay: r.cheersPerDay });
    } catch {
      // No server (offline build) or no mahalle: the card stays away.
    }
  }, []);
  useEffect(() => { void load(); }, [load, mahalleId]);

  // A level that opened since this phone last looked gets its moment once.
  const open = d ? sahaLevel(d.saha.seviye, d.saha.acilis ? Date.parse(d.saha.acilis) : null, now) : 1;
  useEffect(() => {
    if (!d || !mahalleId || open <= 1) return;
    void (async () => {
      let seen: Record<string, number> = {};
      try { seen = JSON.parse((await AsyncStorage.getItem(SEEN_KEY)) ?? '{}') as Record<string, number>; } catch { /* tell again */ }
      if ((seen[mahalleId] ?? 1) >= open) return;
      void AsyncStorage.setItem(SEEN_KEY, JSON.stringify({ ...seen, [mahalleId]: open })).catch(() => {});
      celebrate(open, d);
    })();
  }, [d, mahalleId, open]);

  if (!d) return null;
  const max = sahaMax(d.config);
  const building = open < d.saha.seviye;
  const top = d.saha.seviye >= max;
  const cost = sahaNextCost(d.saha.seviye, d.config);
  const hoursLeft = building && d.saha.acilis ? Math.max(1, Math.ceil((Date.parse(d.saha.acilis) - now) / 3_600_000)) : 0;
  const income = sahaIncome(open, d.config);
  const line = building ? t('saha.buildingLine', { name: nameOf(d.saha.seviye), h: hoursLeft })
    : top ? t('saha.top') : t('saha.next', { name: nameOf(d.saha.seviye + 1) });
  const a11y = `${t('saha.title')}: ${nameOf(open)}. ${income > 0 ? t('saha.incomeA11y', { n: income }) : ''} ${line}`;

  return (
    <PressableScale
      to={0.98} accessibilityRole="button" accessibilityLabel={a11y} disabled={building || top}
      onPress={() => { buzz(); sfx('tap'); openSheet(<GiveSheet d={d} onDone={(next, leveled) => { setD(next); if (leveled) void load(); }} />); }}
      style={{ padding: 12, borderRadius: radius.lg, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line, gap: 12 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Image source={pic(open)} style={{ width: 112, height: 96, opacity: building ? 0.6 : 1 }} contentFit="contain" accessibilityIgnoresInvertColors />
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <Caps>{t('saha.title')}</Caps>
          <T w={600} size={18} numberOfLines={1}>{nameOf(open)}</T>
          <Segments n={open} of={max} height={4} gap={4} style={{ width: 96 }} />
          {income > 0 && <Amount icon="coin" size={20} textSize={14}>{t('saha.income', { n: income })}</Amount>}
        </View>
        {!building && !top && <Icon name="chev" size={18} color={colors.g300} />}
      </View>
      {cost !== null && !building && (
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <T w={500} size={13} color={colors.g200} numberOfLines={1} style={{ flex: 1 }}>{line}</T>
            <T w={600} size={13} color={colors.g200}>{fmt(d.saha.kasa)} / {fmt(cost)}</T>
          </View>
          <Track value={d.saha.kasa / cost} height={6} />
        </View>
      )}
      {(building || top) && <T w={500} size={13} color={colors.g200}>{line}</T>}
    </PressableScale>
  );
}
