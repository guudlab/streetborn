import { HARITA_CENTER, haritaLayout, ilAdi, IL_DISI, type HaritaScope } from '@streetborn/economy';
import { router } from 'expo-router';
import { memo, useEffect, useMemo, useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect } from 'react-native-svg';

import { useGame } from '../game/store.ts';
import { t } from '../i18n/index.ts';
import type { HaritaMahalle, MahalleColor, MahalleEmblem, Meydan } from '../net/api.ts';
import { colors, radius } from '../theme.ts';
import { Emblem } from './emblem.tsx';
import { Icon } from './Icon.tsx';
import { buzz, Caps, T, useNow } from './kit.tsx';
import { BotTag } from './mahalle-mac.tsx';
import { Pop, PressableScale } from './motion.tsx';

// The mahalle map ("Çevre"): a drawn piece of city with the viewer's mahalle in the middle
// and the others around it. It is a drawing, not geography: pins are placed by a seeded
// layout (packages/economy harita.ts), so nobody's real place can be read off it.

const SEA = '#111B24';
const PITCH = '#18230F';

/** Aspect of the map: 1000 x 1000 layout units drawn 4:5. */
export const MAP_RATIO = 1.25;

/** The drawn ground: city blocks, two roads, a strip of sea and two pitches. Static, so it renders once. */
const Ground = memo(function Ground({ width, height }: { width: number; height: number }) {
  const blocks = useMemo(() => {
    const out: { x: number; y: number }[] = [];
    for (let row = -3; row < 16; row++) for (let col = -3; col < 10; col++) out.push({ x: col * 46, y: row * 38 });
    return out;
  }, []);
  return (
    <Svg width={width} height={height} viewBox="0 0 320 400" preserveAspectRatio="xMidYMid slice" accessibilityElementsHidden importantForAccessibility="no">
      <Rect width={320} height={400} fill={colors.ink} />
      <G transform="rotate(-14 160 200)">
        {blocks.map((b, i) => <Rect key={i} x={b.x + 3} y={b.y + 3} width={40} height={32} rx={6} fill={colors.s1} />)}
      </G>
      <Path d="M-10 -10 L140 -10 C110 44 68 66 34 90 C12 106 0 128 -10 150Z" fill={SEA} />
      <Path d="M176 410 C204 364 256 346 330 314 L330 410Z" fill={SEA} />
      <Path d="M-10 214 C80 192 176 226 330 182" stroke={colors.ink} strokeWidth={14} fill="none" />
      <Path d="M206 -10 C184 96 228 214 150 410" stroke={colors.ink} strokeWidth={14} fill="none" />
      <Path d="M-10 214 C80 192 176 226 330 182" stroke={colors.line} strokeWidth={1.5} strokeDasharray="1 9" strokeLinecap="round" fill="none" />
      {[[228, 262], [70, 318]].map(([x, y]) => (
        <G key={x} transform={`translate(${x} ${y}) rotate(-14)`}>
          <Rect x={-23} y={-15} width={46} height={30} rx={5} fill={PITCH} stroke={colors.l900} strokeWidth={1} />
          <Line x1={0} y1={-15} x2={0} y2={15} stroke={colors.l900} strokeWidth={1} />
          <Circle r={5} fill="none" stroke={colors.l900} strokeWidth={1} />
        </G>
      ))}
    </Svg>
  );
});

export interface MapSelf { id: string; name: string; emblem: MahalleEmblem; color: MahalleColor }

/**
 * The map with its pins. `list` is what the server sent for the scope; a pin with a win
 * against it carries a small tick. Tapping a pin calls `onPick`.
 */
export function MapCanvas({ self, list, selected, onPick, compact }: {
  self: MapSelf; list: HaritaMahalle[]; selected?: string | null; onPick?: (m: HaritaMahalle) => void;
  /** A short, non-interactive strip for the mahalle screen card. */
  compact?: boolean;
}) {
  const [w, setW] = useState(0);
  const h = compact ? 132 : Math.round(w * MAP_RATIO);
  const pins = useMemo(() => haritaLayout(self.id, list.map(m => ({ id: m.id, dx: m.dx, dy: m.dy }))), [self.id, list]);
  const onLayout = (e: LayoutChangeEvent) => setW(Math.round(e.nativeEvent.layout.width));
  // The compact strip shows the middle band of the map: the own mahalle and whoever is level with it.
  const top = (y: number) => compact ? h / 2 + ((y - HARITA_CENTER.y) / 1000) * w * MAP_RATIO * 0.55 : (y / 1000) * h;
  const left = (x: number) => (x / 1000) * w;

  return (
    <View onLayout={onLayout} style={{ height: compact ? h : undefined, aspectRatio: compact ? undefined : 1 / MAP_RATIO, borderRadius: compact ? radius.card : radius.lg, overflow: 'hidden', backgroundColor: colors.ink, borderWidth: 1, borderColor: colors.line }}>
      {w > 0 && (
        <>
          <View style={{ position: 'absolute', left: 0, right: 0, top: compact ? (h - w * MAP_RATIO) / 2 : 0 }}>
            <Ground width={w} height={Math.round(w * MAP_RATIO)} />
          </View>
          {list.map((m, i) => {
            const p = pins.find(x => x.id === m.id);
            if (!p) return null;
            const y = top(p.y);
            if (compact && (y < 26 || y > h - 26)) return null;
            return (
              <Pin key={m.id} x={left(p.x)} y={y} i={i} m={m} small={compact} selected={selected === m.id} onPress={onPick && !compact ? () => onPick(m) : undefined} />
            );
          })}
          <SelfPin x={left(HARITA_CENTER.x)} y={top(HARITA_CENTER.y)} self={self} small={compact} />
        </>
      )}
    </View>
  );
}

const LABEL = { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, backgroundColor: 'rgba(13,13,13,.86)' } as const;

function Pin({ x, y, i, m, small, selected, onPress }: { x: number; y: number; i: number; m: HaritaMahalle; small?: boolean; selected: boolean; onPress?: () => void }) {
  const size = small ? 28 : 40;
  const won = m.record[0] > 0;
  const label = t('cevre.pinA11y', { name: m.name, level: m.level }) + (m.bot ? t('lig.botA11y') : '') + (won ? t('cevre.wonA11y') : '');
  const body = (
    <>
      <View>
        <Emblem shape={m.emblem} color={m.color} name={m.name} size={size} />
        {won && !small && (
          <View style={{ position: 'absolute', top: -4, right: -6, width: 18, height: 18, borderRadius: 9, backgroundColor: colors.l600, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.ink }}>
            <Icon name="check" size={10} color={colors.ink} />
          </View>
        )}
      </View>
      {!small && (
        <View style={[LABEL, selected && { backgroundColor: colors.g100 }]}>
          <T w={600} size={12} color={selected ? colors.ink : colors.g100} numberOfLines={1} style={{ maxWidth: 112 }}>{m.name}</T>
        </View>
      )}
    </>
  );
  // 132 wide and centred on the point, so a long name never pushes the crest off its place.
  const frame = { position: 'absolute' as const, left: x - 66, top: y - size / 2 - 6, width: 132, alignItems: 'center' as const };
  return (
    <Pop delay={Math.min(i, 8) * 40} from={0.8} style={frame}>
      {onPress ? (
        <PressableScale accessibilityRole="button" accessibilityLabel={label} onPress={() => { buzz('select'); onPress(); }} hitSlop={6} style={{ alignItems: 'center', gap: 4, paddingVertical: 6, minWidth: 48 }}>
          {body}
        </PressableScale>
      ) : <View style={{ alignItems: 'center', gap: 4, paddingVertical: 6, opacity: small ? 0.7 : 1 }}>{body}</View>}
    </Pop>
  );
}

function SelfPin({ x, y, self, small }: { x: number; y: number; self: MapSelf; small?: boolean }) {
  const size = small ? 40 : 48;
  const ring = size + 20;
  return (
    <View pointerEvents="none" accessible accessibilityLabel={t('cevre.selfA11y', { name: self.name })} style={{ position: 'absolute', left: x - 66, top: y - ring / 2, width: 132, alignItems: 'center', gap: 2 }}>
      {/* The one lime mark on the map: where we are. */}
      <View style={{ width: ring, height: ring, borderRadius: ring / 2, borderWidth: 1.5, borderColor: colors.l600, backgroundColor: 'rgba(207,253,92,.08)', alignItems: 'center', justifyContent: 'center', shadowColor: colors.l600, shadowOpacity: 0.35, shadowRadius: 16, shadowOffset: { width: 0, height: 0 } }}>
        <Emblem shape={self.emblem} color={self.color} name={self.name} size={size} />
      </View>
      {!small && (
        <View style={LABEL}>
          <T w={600} size={12} color={colors.l500} numberOfLines={1} style={{ maxWidth: 112 }}>{self.name}</T>
        </View>
      )}
    </View>
  );
}

/** Name of a scope's area: the district, the province, or everyone. */
export function scopeLabel(scope: HaritaScope, il: number, ilce: string): string {
  if (scope === 'yakin') return t('cevre.scope.yakin');
  if (scope === 'tum') return t('cevre.scope.tum');
  if (scope === 'il') return il === IL_DISI ? t('yer.abroad') : ilAdi(il) ?? '';
  return ilce;
}

/** "Kadıköy, İstanbul", or the province alone, or "Türkiye dışı". */
export function yerText(il: number | null | undefined, ilce: string | null | undefined): string {
  if (il === null || il === undefined) return '';
  if (il === IL_DISI) return t('yer.abroad');
  return [ilce, ilAdi(il)].filter(Boolean).join(', ');
}

/** iOS-style segmented control: a quiet track, the chosen segment lifted. */
export function Segmented<V extends string>({ options, value, onChange }: { options: { value: V; label: string }[]; value: V; onChange(v: V): void }) {
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', padding: 4, borderRadius: 22, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line }}>
      {options.map(o => {
        const on = o.value === value;
        return (
          <PressableScale
            key={o.value} to={0.98} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={o.label}
            onPress={() => { if (!on) { buzz('select'); onChange(o.value); } }}
            style={{ flex: 1, minHeight: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, backgroundColor: on ? colors.s3 : 'transparent' }}
          >
            <T w={600} size={14} color={on ? colors.g100 : colors.g300} numberOfLines={1}>{o.label}</T>
          </PressableScale>
        );
      })}
    </View>
  );
}

/** A challenge seen from the caller's mahalle: who the other side is and the score so far (or the final one). */
export function meydanView(m: Meydan, mahalleId: string) {
  const home = m.evId === mahalleId;
  const mine = home ? m.evHalf : m.rakipHalf;
  const theirs = home ? m.rakipHalf : m.evHalf;
  const closed = m.status === 'closed' && m.homeGoals !== null && m.awayGoals !== null;
  // Final halves are stored from the challenger's side: [home, away] in each side's matches.
  const d = m.detail;
  const ourHalf: [number, number] = closed && d ? (home ? d.home : [d.away[1], d.away[0]]) : [mine[0], mine[1]];
  const theirHalf: [number, number] = closed && d ? (home ? d.away : [d.home[1], d.home[0]]) : [theirs[1], theirs[0]];
  const us = closed ? (home ? m.homeGoals! : m.awayGoals!) : ourHalf[0] + theirHalf[0];
  const them = closed ? (home ? m.awayGoals! : m.homeGoals!) : ourHalf[1] + theirHalf[1];
  return {
    home, closed, us, them, ourHalf, theirHalf,
    own: home ? m.ev : m.rakip, other: home ? m.rakip : m.ev,
    ourPlayed: mine[2], theirPlayed: theirs[2],
    result: us > them ? 'W' as const : us < them ? 'L' as const : 'D' as const,
  };
}

/** "18 sa", "42 dk" or "" once the time is up. */
export function leftText(endsAt: string, now: number): string {
  const ms = Date.parse(endsAt) - now;
  if (ms <= 0) return '';
  const min = Math.ceil(ms / 60_000);
  return min >= 60 ? t('meydan.leftH', { n: Math.floor(min / 60) }) : t('meydan.leftM', { n: min });
}

/** One line for a challenge: the rival's crest, the score and the time left or the result. */
export function MeydanRow({ m, mahalleId }: { m: Meydan; mahalleId: string }) {
  const now = useNow(30_000);
  const v = meydanView(m, mahalleId);
  const left = leftText(m.endsAt, now);
  const state = v.closed ? t(`meydan.result.${v.result}`) : left ? t('meydan.left', { time: left }) : t('meydan.closing');
  return (
    <PressableScale
      accessibilityRole="button" accessibilityLabel={t('meydan.rowA11y', { name: v.other.name, us: v.us, them: v.them, state })}
      onPress={() => { buzz(); router.push({ pathname: '/meydan', params: { id: m.id } }); }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: colors.s2 }}
    >
      <Emblem shape={v.other.emblem} color={v.other.color} name={v.other.name} size={36} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <T w={600} size={15} numberOfLines={1} style={{ flexShrink: 1 }}>{v.other.name}</T>
          {v.other.bot && <BotTag />}
        </View>
        <T w={500} size={13} color={!v.closed && !m.played ? colors.l500 : colors.g300} numberOfLines={1}>
          {!v.closed && !m.played ? t('meydan.yourTurn') : state}
        </T>
      </View>
      <T w={600} size={20} style={{ fontVariant: ['tabular-nums'] }}>{v.us} – {v.them}</T>
      <Icon name="chev" size={18} color={colors.g300} />
    </PressableScale>
  );
}

/**
 * The mahalle screen's way into the map: a strip of the map with our crest, the place, and
 * any challenge that is open or just ended.
 */
export function CevreCard() {
  const mahalle = useGame(s => s.mahalle);
  const meydanlar = useGame(s => s.meydanlar);
  const refresh = useGame(s => s.refreshMeydanlar);
  const me = useGame(s => s.mahalleToday?.me);
  useEffect(() => { void refresh(); }, [refresh]);
  if (!mahalle) return null;
  const placed = mahalle.il !== null && mahalle.il !== undefined;
  const captain = !!me && mahalle.captainId === me;
  const rows = [meydanlar?.giden, meydanlar?.gelen].filter((m): m is Meydan => !!m);
  const line = placed ? yerText(mahalle.il, mahalle.ilce) : captain ? t('cevre.card.place') : t('cevre.card.wait');

  return (
    <View style={{ padding: 8, borderRadius: radius.lg, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line, gap: 8 }}>
      <PressableScale
        to={0.98} accessibilityRole="button" accessibilityLabel={`${t('cevre.title')}. ${line}`}
        onPress={() => { buzz(); router.push(placed || !captain ? '/cevre' : '/mahalle-yer'); }}
        style={{ gap: 8 }}
      >
        <MapCanvas compact self={mahalle} list={[]} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingBottom: rows.length ? 0 : 4, minHeight: 36 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Caps>{t('cevre.title')}</Caps>
            <T w={600} size={15} numberOfLines={1}>{line}</T>
          </View>
          <Icon name="chev" size={18} color={colors.g300} />
        </View>
      </PressableScale>
      {rows.map(m => <MeydanRow key={m.id} m={m} mahalleId={mahalle.id} />)}
    </View>
  );
}
