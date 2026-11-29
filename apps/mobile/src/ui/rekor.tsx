// Mahalle record board on the Gelişim tab: who holds the best score of the selected drill
// in the player's mahalle, this week and all time, the drill of the week, and a one-time
// notice when a member beats the player's record.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { addDays, istanbulDay, rekorBoard, rekorPassed, weekStart, weeklyDrill, type RekorScope, type RekorState } from '@streetborn/economy';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { DRILLS, type DrillKey } from '../game/rules.ts';
import { DRILL_KEY, SERVER_DRILL, useGame } from '../game/store.ts';
import { t } from '../i18n/index.ts';
import { colors, radius } from '../theme.ts';
import { Icon } from './Icon.tsx';
import { Caps, H3, T, tap } from './kit.tsx';
import { PressableScale } from './motion.tsx';
import { openSheet, SheetText, toast } from './overlay.tsx';
import { Ico } from './sade.tsx';

/** The drill of this week: the mahalle's weekly record race. */
export const weeklyKey = (): DrillKey => DRILL_KEY[weeklyDrill(weekStart(istanbulDay(Date.now())))];

const SEEN_KEY = 'streetborn.rekor.seen.v1';
const name = (r: { name: string; me: boolean }) => (r.me ? t('rekor.me') : r.name || '?');

/** Tells the player once when a mahalle member beats one of their records. */
export function useRekorNotice() {
  const rekorlar = useGame(s => s.rekorlar);
  useEffect(() => {
    if (!rekorlar) return;
    const passed = rekorPassed(rekorlar);
    if (passed.length === 0) return;
    let off = false;
    void (async () => {
      let seen: string[] = [];
      try { seen = JSON.parse((await AsyncStorage.getItem(SEEN_KEY)) ?? '[]') as string[]; } catch { /* a damaged list tells again */ }
      const fresh = passed.filter(p => !seen.includes(`${p.drill}:${p.id}:${p.best}`));
      if (off || fresh.length === 0) return;
      const p = fresh[0]!;
      toast(t('rekor.passed', { name: p.name || '?', drill: DRILLS[DRILL_KEY[p.drill]].name, score: p.best }));
      const next = [...seen, ...fresh.map(f => `${f.drill}:${f.id}:${f.best}`)].slice(-60);
      void AsyncStorage.setItem(SEEN_KEY, JSON.stringify(next)).catch(() => {});
    })();
    return () => { off = true; };
  }, [rekorlar]);
}

/** One line under the selected drill: the mahalle's leader and the player's place. Opens the board. */
export function RekorLine({ drill }: { drill: DrillKey }) {
  const rekorlar = useGame(s => s.rekorlar);
  if (!rekorlar) return null;
  const weekly = weeklyKey() === drill;
  const scope: RekorScope = weekly ? 'week' : 'all';
  const rows = rekorBoard(rekorlar, SERVER_DRILL[drill], scope);
  const top = rows[0], mine = rows.find(r => r.me);
  const alone = rekorlar.members.length < 2;
  const sub = alone ? t('rekor.alone')
    : !top ? t('rekor.first')
      : top.me ? t('rekor.leader', { name: t('rekor.me'), score: top.score })
        : `${t('rekor.leader', { name: name(top), score: top.score })}${mine ? ` · ${t('rekor.you', { rank: mine.rank })}` : ''}`;
  const title = t(weekly ? 'rekor.weekly' : 'rekor.title');
  return (
    <PressableScale
      accessibilityRole="button" accessibilityLabel={`${title}. ${sub}`}
      onPress={() => { tap(); openSheet(<RekorSheet drill={drill} rekorlar={rekorlar} first={scope} />); }}
      style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 16, borderRadius: radius.card, backgroundColor: colors.s1, borderWidth: 1, borderColor: weekly ? colors.l600 : colors.line }}
    >
      <Ico name={weekly ? 'cup' : 'arma'} size={32} />
      <View style={{ flex: 1, gap: 2 }}>
        <Caps color={weekly ? colors.l600 : colors.g200}>{title}</Caps>
        <T w={600} size={14} numberOfLines={1}>{sub}</T>
      </View>
      <Icon name="chev" size={16} color={colors.g200} />
    </PressableScale>
  );
}

function RekorSheet({ drill, rekorlar, first }: { drill: DrillKey; rekorlar: RekorState; first: RekorScope }) {
  const [scope, setScope] = useState<RekorScope>(first);
  const rows = rekorBoard(rekorlar, SERVER_DRILL[drill], scope);
  // Last week's race had its own drill; its winner is shown whatever drill is open.
  const lastDrill = weeklyDrill(addDays(rekorlar.week, -7));
  const winner = rekorBoard(rekorlar, lastDrill, 'last')[0];
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Ico name={weeklyKey() === drill ? 'cup' : 'arma'} size={40} />
        <View style={{ flex: 1, gap: 2 }}>
          <H3>{DRILLS[drill].name}</H3>
          <Caps>{t(weeklyKey() === drill ? 'rekor.weekly' : 'rekor.title')}</Caps>
        </View>
      </View>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 8 }}>
        {(['week', 'all'] as const).map(s => (
          <PressableScale
            key={s} accessibilityRole="radio" accessibilityState={{ selected: scope === s }} onPress={() => { tap(); setScope(s); }}
            style={{ flex: 1, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: scope === s ? colors.l600 : colors.s2, borderWidth: 1, borderColor: scope === s ? colors.l600 : colors.line }}
          >
            <T w={600} size={14} color={scope === s ? colors.ink : colors.g100}>{t(`rekor.scope.${s}`)}</T>
          </PressableScale>
        ))}
      </View>
      {rows.length === 0 ? <SheetText>{t(rekorlar.members.length < 2 ? 'rekor.alone' : 'rekor.empty')}</SheetText> : (
        <View style={{ gap: 4 }}>
          {rows.slice(0, 12).map(r => (
            <View key={r.id} accessible accessibilityLabel={t('rekor.row', { rank: r.rank, name: name(r), score: r.score })}
              style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: r.me ? colors.s3 : 'transparent' }}>
              <T w={600} size={15} color={r.rank === 1 ? colors.l600 : colors.g200} style={{ width: 24 }}>{r.rank}</T>
              <T w={r.me ? 600 : 500} size={15} numberOfLines={1} style={{ flex: 1 }}>{name(r)}</T>
              <T w={600} size={17} color={r.rank === 1 ? colors.l600 : colors.g100}>{r.score}</T>
            </View>
          ))}
        </View>
      )}
      {rows.length > 0 && rekorlar.members.length < 2 && <SheetText>{t('rekor.alone')}</SheetText>}
      {winner && <SheetText>{t('rekor.lastWinner', { name: name(winner), drill: DRILLS[DRILL_KEY[lastDrill]].name, score: winner.score })}</SheetText>}
    </>
  );
}
