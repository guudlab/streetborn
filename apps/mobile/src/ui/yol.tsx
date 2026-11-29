// Antrenman yolu on the Gelişim tab: the week's stars as a track with coin stops, and the
// training streak below it. Tapping a reached stop collects it; the server checks and pays.
import { DEFAULT_CONFIG } from '@streetborn/economy';
import { useState } from 'react';
import { View } from 'react-native';

import { sfx } from '../audio/audio.ts';
import { localYolView, useGame } from '../game/store.ts';
import { t } from '../i18n/index.ts';
import { colors, radius, shadow } from '../theme.ts';
import { Icon } from './Icon.tsx';
import { buzz, Caps, T } from './kit.tsx';
import { Pop, PressableScale } from './motion.tsx';
import { toast } from './overlay.tsx';
import { Amount, Ico } from './sade.tsx';
import { Star } from './drills/common.tsx';

const NODE = 44;
const cfg = DEFAULT_CONFIG.training.yol;
/** Offline, before the first drill: an empty track. */
const LOCAL_EMPTY = localYolView();

export function YolStrip() {
  const yol = useGame(s => s.yol ?? (s.mode === 'local' ? LOCAL_EMPTY : null));
  const [busy, setBusy] = useState(false);
  if (!yol || yol.stops.length === 0) return null;
  const last = yol.stops[yol.stops.length - 1]!;
  const { streak } = yol;

  const claim = async (what: number | 'seri') => {
    if (busy) return;
    setBusy(true);
    const coin = await useGame.getState().claimYol(what);
    setBusy(false);
    if (coin === null) return toast(t('yol.failed'), 'error');
    if (coin > 0) { buzz('success'); sfx('coin'); toast(t('yol.got', { n: coin }), 'success'); }
  };

  // One block of streak days: a block just completed stays full until the next day.
  const filled = streak.days === 0 ? 0 : ((streak.days - 1) % cfg.streakDays) + 1;
  const seriText = yol.seriDue.length ? t('yol.seri.claim', { coin: yol.seriDue.length * cfg.streakCoin })
    : streak.days === 0 ? t('yol.seri.start', { n: cfg.streakDays, coin: cfg.streakCoin })
      : `${t('yol.seri', { n: streak.days })} · ${t('yol.seri.next', { n: yol.seriLeft, coin: cfg.streakCoin })}`;
  const guardText = t(streak.guard ? 'yol.guard.off' : 'yol.guard.on');

  return (
    <View style={{ borderRadius: radius.lg, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 12 }}>
      <View accessible accessibilityLabel={`${t('yol.title')}. ${t('yol.a11y', { n: yol.stars, of: last.stars })}${yol.weeks ? `. ${t('yol.badge')} ×${yol.weeks}` : ''}`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Caps style={{ flex: 1 }}>{t('yol.title')}</Caps>
        {yol.weeks > 0 && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Ico name="cup" size={20} />
            <T w={600} size={13} color={colors.g200}>×{yol.weeks}</T>
          </View>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Star size={16} on />
          <T w={600} size={15}>{yol.stars}<T w={500} size={13} color={colors.g200}> / {last.stars}</T></T>
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        {yol.stops.map((s, i) => {
          const from = i === 0 ? 0 : yol.stops[i - 1]!.stars;
          const fill = Math.max(0, Math.min(1, (yol.stars - from) / (s.stars - from)));
          const ready = s.reached && !s.claimed;
          const final = i === yol.stops.length - 1;
          const state = t(s.claimed ? 'yol.done' : ready ? 'yol.ready' : 'yol.locked');
          return (
            <View key={i} style={{ flex: 1, flexDirection: 'row', alignItems: 'flex-start' }}>
              <View style={{ flex: 1, height: NODE, justifyContent: 'center' }}>
                <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.s3, overflow: 'hidden', marginHorizontal: 4 }}>
                  <View style={{ width: `${fill * 100}%`, height: '100%', backgroundColor: colors.l600 }} />
                </View>
              </View>
              <PressableScale
                accessibilityRole="button" disabled={!ready || busy} onPress={() => void claim(i)}
                accessibilityLabel={`${t('yol.stop', { stars: s.stars, coin: s.coin, state })}${final ? `, ${t('yol.badge')}` : ''}`}
                style={{ alignItems: 'center', gap: 4, minWidth: NODE }}
              >
                <View style={[{
                  width: NODE, height: NODE, borderRadius: NODE / 2, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: ready ? colors.l600 : colors.s2, borderWidth: 1, borderColor: ready ? colors.l600 : s.claimed ? colors.l600 : colors.line,
                }, ready && shadow.lime]}>
                  {s.claimed ? <Pop><Icon name="check" size={22} color={colors.l600} /></Pop>
                    : <Ico name={final ? 'cup' : 'coin'} size={26} dim={!s.reached} />}
                </View>
                {ready ? <T w={600} size={13} color={colors.l600}>{t('yol.claim')}</T>
                  : <Amount icon="coin" size={14} textSize={13} color={s.claimed ? colors.g200 : colors.g100}>{s.coin}</Amount>}
              </PressableScale>
            </View>
          );
        })}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
        <View accessible accessibilityLabel={`${seriText}. ${guardText}`} style={{ flex: 1, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {Array.from({ length: cfg.streakDays }, (_, i) => (
              <View key={i} style={{
                width: 12, height: 12, borderRadius: 6, backgroundColor: i < filled ? colors.l600 : colors.s3,
                // Today's dot waits with an outline until the player trains.
                ...(i === filled && !streak.today && { borderWidth: 1, borderColor: colors.l600 }),
              }} />
            ))}
            <Icon name="shield" size={16} color={streak.guard ? colors.g200 : colors.l600} />
          </View>
          <T w={500} size={13} color={colors.g200}>{seriText}</T>
        </View>
        {yol.seriDue.length > 0 && (
          <PressableScale
            accessibilityRole="button" disabled={busy} onPress={() => void claim('seri')} accessibilityLabel={`${seriText}, ${t('yol.claim')}`}
            style={[{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: colors.l600, flexDirection: 'row', alignItems: 'center', gap: 4 }, shadow.lime]}
          >
            <Ico name="coin" size={18} />
            <T w={600} size={14} color={colors.ink}>{t('yol.claim')}</T>
          </PressableScale>
        )}
      </View>
    </View>
  );
}
