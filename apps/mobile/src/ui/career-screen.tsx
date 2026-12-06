import { DEFAULT_CONFIG } from '@streetborn/economy';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { sfx } from '../audio/audio.ts';
import { leagueToday, multiplierLabel, standings, tierName } from '../game/career.ts';
import { num } from '../game/format.ts';
import { useGame } from '../game/store.ts';
import { loadSquad, type CareerOffer, type Squad, type SquadPlayer } from '../net/api.ts';
import { colors, radius } from '../theme.ts';
import { openEnergySheet } from './energy.tsx';
import { Icon } from './Icon.tsx';
import { buzz, Caps, Cta, Ghost, H3, T, Track } from './kit.tsx';
import { Shell } from './mahalle.tsx';
import { Enter, PressableScale, Skeleton } from './motion.tsx';
import { ErrorState } from './states.tsx';
import { Amount, Bubble, Ico, type IconAsset } from './sade.tsx';
import { closeSheet, openSheet, SheetText, toast } from './overlay.tsx';
import { t } from '../i18n/index.ts';

const cfg = DEFAULT_CONFIG.career;
/** A double round robin: every other team twice, one round a day. */
const SEASON_DAYS = (cfg.teams - 1) * 2;

const KIND_LABEL = {
  direct: 'career.kind.direct', trial: 'career.kind.trial', better: 'career.kind.better',
  renew: 'career.kind.renew', promote: 'career.kind.promote', weaker: 'career.kind.weaker',
} as const;

// Online career screen (opened from the home chip): offers (first, trial, season end),
// the contract with coach trust and the league table, or the road to the first offer.
export function CareerScreen() {
  const career = useGame(s => s.career);
  const tried = useGame(s => s.careerTried);
  const refresh = useGame(s => s.refreshCareer);
  useEffect(() => { void refresh(); }, [refresh]);

  if (!career) {
    return (
      <Shell title={t('offers.title')}>
        {tried ? <ErrorState onRetry={refresh} /> : <CareerSkeleton />}
      </Shell>
    );
  }

  const contract = career.contract?.active ? career.contract : null;
  const lastSeason = career.season?.status === 'done' ? career.season : null;

  return (
    <Shell title={contract ? contract.clubName : t('offers.title')} onRefresh={refresh}>
      {lastSeason && !contract && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 20, backgroundColor: colors.l900 }}>
          <Ico name="cup" size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <T w={600} size={15} color={colors.l500}>{t('career.lastSeason', { place: lastSeason.place ?? 0, tier: tierName(lastSeason.tier) })}</T>
            {(lastSeason.prize ?? 0) > 0 && <Amount icon="coin" size={18} textSize={14}>+{lastSeason.prize ?? 0}</Amount>}
          </View>
        </View>
      )}

      {contract ? <Contract /> : career.offers.length > 0 ? (
        <View style={{ gap: 12 }}>
          {career.offers.map((o, i) => <Enter key={o.id} i={i}><OfferCard offer={o} lead={o.id === leadOffer(career.offers)} /></Enter>)}
        </View>
      ) : <Road />}
    </Shell>
  );
}

/** The offer worth the most a week (that can still be taken): the one lit card with the lime button. */
function leadOffer(offers: CareerOffer[]): string | null {
  let best: CareerOffer | null = null;
  for (const o of offers) if (o.status !== 'trial_failed' && (!best || o.salaryWeekly > best.salaryWeekly)) best = o;
  return best?.id ?? null;
}

/** The shape of the contract card and two offers, while the first answer is on its way. */
function CareerSkeleton() {
  return (
    <View style={{ gap: 12 }}>
      <Skeleton height={178} radius={24} />
      <Skeleton height={178} radius={24} />
    </View>
  );
}

function OfferCard({ offer, lead }: { offer: CareerOffer; lead: boolean }) {
  const [busy, setBusy] = useState(false);
  const trial = offer.kind === 'trial';

  async function sign() {
    closeSheet();
    setBusy(true);
    try {
      await useGame.getState().acceptOffer(offer.id);
      toast(t('offers.signed'), 'success'); buzz('success'); sfx('unlock');
    } catch {
      toast(t('career.failed'), { kind: 'error', action: { label: t('common.retry'), onPress: () => void sign() } });
    }
    setBusy(false);
  }

  async function playTrial() {
    setBusy(true);
    const r = await useGame.getState().startMatch('trial', offer.id);
    setBusy(false);
    if (r === 'no_energy') return openEnergySheet();
    if (r !== 'ok') return toast(t('hub.startFailed'), 'error');
    router.push('/mac');
  }

  const confirm = () => openSheet(
    <>
      <H3>{t('offers.signTitle', { club: offer.clubName })}</H3>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Fact icon="coin" value={num(offer.salaryWeekly)} label={t('career.fact.salary')} />
        <Fact icon="coinStack" value={multiplierLabel(offer.tier)} label={t('career.fact.multiplier')} />
        <Fact icon="sezonKart" value={t('career.fact.days', { n: SEASON_DAYS })} label={t('career.fact.season')} />
      </View>
      <Cta onPress={() => void sign()}>{t('offers.sign')}</Cta>
      <Ghost onPress={closeSheet}>{t('common.cancel')}</Ghost>
    </>,
  );

  const failed = offer.status === 'trial_failed';
  const needsTrial = trial && offer.status === 'open';
  const highlight = offer.kind === 'better' || offer.kind === 'promote';
  const terms = t('career.offerLine', { mult: multiplierLabel(offer.tier), days: SEASON_DAYS });
  const trialLine = !trial ? null : offer.status === 'trial_passed' ? t('career.trialPassedLine') : needsTrial ? t('career.trialLine', { n: num(cfg.trialMinRating / 10, 1) }) : null;
  // Only the best offer is lit and gets the lime button; the others stay quiet.
  const Btn = lead ? Cta : Ghost;
  return (
    <View style={{ borderRadius: radius.lg, backgroundColor: lead ? 'rgba(63,77,24,.28)' : colors.s1, borderWidth: lead ? 1.5 : 1, borderColor: lead ? colors.l600 : colors.line, padding: 16, gap: 12, opacity: failed ? 0.55 : 1 }}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <Ico name="kulup" size={48} />
        <View style={{ flex: 1, gap: 2 }}>
          <T w={600} size={17} numberOfLines={1}>{offer.clubName}</T>
          <T w={500} size={13} color={colors.g200} numberOfLines={1}>{tierName(offer.tier)}</T>
        </View>
        <View style={{ alignItems: 'flex-end' }} accessible accessibilityLabel={`${num(offer.salaryWeekly)} coin ${t('career.perWeek')}`}>
          <T w={600} size={24} style={{ lineHeight: 28, fontVariant: ['tabular-nums'] }}>{num(offer.salaryWeekly)}</T>
          <T w={500} size={12} color={colors.g200}>{t('career.coinPerWeek')}</T>
        </View>
      </View>
      <View style={{ gap: 4 }}>
        <T w={500} size={14}>{terms}</T>
        {offer.kind !== 'trial' && <T w={500} size={13} color={highlight ? colors.l600 : colors.g200}>{t(KIND_LABEL[offer.kind])}</T>}
        {trialLine && <T w={500} size={13} color={offer.status === 'trial_passed' ? colors.l600 : colors.g200}>{trialLine}</T>}
      </View>
      {failed
        ? <T size={13} color={colors.g200}>{t('career.trialFailed')}</T>
        : needsTrial
          ? <Btn busy={busy} onPress={() => void playTrial()}>{t('career.playTrial')}</Btn>
          : <Btn busy={busy} onPress={confirm}>{t('offers.sign')}</Btn>}
    </View>
  );
}

/** One term of a deal: a picture, a big value and a word under it. */
function Fact({ icon, value, label, lime }: { icon: IconAsset; value: string; label: string; lime?: boolean }) {
  return (
    <View
      accessible accessibilityLabel={`${label} ${value}`}
      style={{ flex: 1, alignItems: 'center', gap: 2, paddingVertical: 12, paddingHorizontal: 4, borderRadius: 16, backgroundColor: lime ? colors.l900 : colors.s2 }}
    >
      <Ico name={icon} size={30} />
      <T w={600} size={16} color={lime ? colors.l500 : colors.g100} numberOfLines={1}>{value}</T>
      <T w={600} size={12} color={colors.g300} numberOfLines={1}>{label}</T>
    </View>
  );
}

function Tag({ children, lime }: { children: string; lime?: boolean }) {
  return (
    <View style={{ alignSelf: 'flex-start', height: 28, paddingHorizontal: 12, borderRadius: 14, justifyContent: 'center', backgroundColor: lime ? colors.l900 : colors.s3 }}>
      <T w={600} size={12} color={lime ? colors.l500 : colors.g100}>{children}</T>
    </View>
  );
}

function Contract() {
  const career = useGame(s => s.career)!;
  const contract = career.contract!;
  const today = leagueToday(career);
  const table = standings(career);
  const rows = table?.rows ?? [];

  return (
    <>
      <View style={{ padding: 16, borderRadius: 20, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line, gap: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Ico name="kulup" size={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <T w={600} size={12} color={colors.g200}>{tierName(contract.tier)}</T>
            {today && <T w={600} size={15}>{t('league.dayShort', { n: today.round + 1, total: today.rounds })}</T>}
          </View>
          <View style={{ alignItems: 'flex-end', gap: 4 }}>
            <Amount icon="coin" size={22} textSize={16}>{num(contract.salaryWeekly)}</Amount>
            <Tag lime>{multiplierLabel(contract.tier)}</Tag>
          </View>
        </View>
        <PressableScale
          accessibilityRole="button" accessibilityLabel={`${t('career.trust')} ${career.trust}`}
          onPress={() => openSheet(<><H3>{t('career.trust')}</H3><SheetText>{t('career.trustHint')}</SheetText><Cta onPress={closeSheet}>{t('common.ok')}</Cta></>)}
          style={{ gap: 8 }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="whistle" size={18} color={colors.g200} />
            <T w={600} size={14} style={{ flex: 1 }}>{t('career.trust')}</T>
            <T w={600} size={15} color={career.trust >= 70 ? colors.l500 : career.trust < 40 ? colors.bad : colors.g100}>{career.trust}</T>
            <Icon name="info" size={16} color={colors.g300} />
          </View>
          <TrustBar trust={career.trust} />
        </PressableScale>
      </View>

      {table && (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Ico name="cup" size={24} /><Caps>{t('league.table')}</Caps></View>
          <View style={{ borderRadius: 16, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' }}>
            <Row head pos="#" name={t('league.team')} p={t('league.p')} gd={t('league.gd')} pts={t('league.pts')} />
            {rows.map((r, i) => (
              <Row key={r.key} pos={String(i + 1)} name={r.name} p={String(r.played)} gd={String(r.goalsFor - r.goalsAgainst)} pts={String(r.points)} me={r.index === 0} />
            ))}
          </View>
        </View>
      )}

      <SquadSections rivalKey={today?.opponentKey ?? null} rivalName={today?.opponent ?? null} />
    </>
  );
}

/**
 * The real players around the club: teammates, the players of today's rival and the tier's
 * top scorers. Display only: every player still plays their own league season.
 */
function SquadSections({ rivalKey, rivalName }: { rivalKey: string | null; rivalName: string | null }) {
  const [squad, setSquad] = useState<Squad | null>(null);
  useEffect(() => {
    let live = true;
    loadSquad(rivalKey).then(s => { if (live) setSquad(s); }).catch(e => console.warn('Could not load the squad', e));
    return () => { live = false; };
  }, [rivalKey]);
  if (!squad) return null;

  const own = squad.myGoals > 0 && !squad.scorers.some(p => p.me);
  return (
    <>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Ico name="oyuncu" size={24} /><Caps>{t('squad.title')}</Caps></View>
        {squad.mates.length === 0
          ? <T w={500} size={14} color={colors.g200}>{t('squad.empty')}</T>
          : <People players={squad.mates} />}
        {squad.mateCount > squad.mates.length && <T w={500} size={13} color={colors.g300}>{t('squad.more', { n: squad.mateCount - squad.mates.length })}</T>}
      </View>

      {squad.rivals.length > 0 && rivalName && (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Ico name="kulup" size={24} /><Caps>{t('squad.rival', { club: rivalName })}</Caps></View>
          <People players={squad.rivals} />
        </View>
      )}

      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Ico name="ball" size={24} /><Caps>{t('squad.scorers')}</Caps></View>
        {squad.scorers.length === 0
          ? <T w={500} size={14} color={colors.g200}>{t('squad.scorersEmpty')}</T>
          : (
            <View style={{ borderRadius: 16, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' }}>
              {squad.scorers.map((p, i) => <Scorer key={p.id} pos={i + 1} player={p} first={i === 0} />)}
              {own && <Scorer pos={squad.myRank} player={{ id: 'me', kod: '', nick: t('squad.you'), level: 0, goals: squad.myGoals, me: true }} />}
            </View>
          )}
      </View>
    </>
  );
}

const openPlayer = (id: string) => { buzz(); router.push({ pathname: '/oyuncu', params: { id } }); };
const initials = (nick: string | null) => (nick ?? '?').slice(0, 2).toLocaleUpperCase('tr');

/** Player cards in rows of three, like the mahalle members. A tap opens the profile. */
function People({ players }: { players: SquadPlayer[] }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {players.map(p => (
        <PressableScale
          key={p.id} onPress={() => openPlayer(p.id)}
          accessibilityRole="button" accessibilityLabel={`${p.nick ?? ''}, ${t('mahalle.home.level', { n: p.level })}, ${t('squad.goals', { n: p.goals })}`}
          style={{ width: '31%', flexGrow: 1, maxWidth: '32%', alignItems: 'center', gap: 4, paddingVertical: 12, borderRadius: 16, backgroundColor: colors.s2 }}
        >
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.s3, alignItems: 'center', justifyContent: 'center' }}>
            <T w={600} size={14}>{initials(p.nick)}</T>
          </View>
          <T w={600} size={13} numberOfLines={1} style={{ maxWidth: '90%' }}>{p.nick}</T>
          <T w={600} size={12} color={colors.g300}>{t('mahalle.home.level', { n: p.level })}</T>
        </PressableScale>
      ))}
    </View>
  );
}

function Scorer({ pos, player, first }: { pos: number; player: SquadPlayer; first?: boolean }) {
  const c = player.me ? colors.l500 : colors.g100;
  const row = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12, borderTopWidth: first ? 0 : 1, borderTopColor: colors.line, backgroundColor: player.me ? colors.l900 : 'transparent' }}>
      <T w={600} size={13} color={c} style={{ width: 22 }}>{pos}</T>
      <View style={{ flex: 1 }}>
        <T w={player.me ? 700 : 600} size={14} color={c} numberOfLines={1}>{player.me ? t('squad.you') : player.nick}</T>
        {player.club && <T w={500} size={12} color={colors.g300} numberOfLines={1}>{player.club}</T>}
      </View>
      <Amount icon="ball" size={18} textSize={15}>{player.goals}</Amount>
    </View>
  );
  if (player.me) return <View accessible accessibilityLabel={`${pos}. ${t('squad.you')}, ${t('squad.goals', { n: player.goals })}`}>{row}</View>;
  return (
    <PressableScale onPress={() => openPlayer(player.id)} accessibilityRole="button" accessibilityLabel={`${pos}. ${player.nick ?? ''}, ${player.club ?? ''}, ${t('squad.goals', { n: player.goals })}`}>
      {row}
    </PressableScale>
  );
}

/** Coach trust with the two marks that matter at season end: renew and promotion. */
function TrustBar({ trust }: { trust: number }) {
  const marks: [number, string][] = [[cfg.trustRenewMin, t('career.trust.renew')], [cfg.trustPromoteMin, t('career.trust.promote')]];
  return (
    <View style={{ gap: 4 }}>
      <View>
        <Track value={trust / 100} color={trust >= cfg.trustPromoteMin ? colors.l500 : trust < cfg.trustRenewMin ? colors.bad : colors.l600} />
        {marks.map(([at]) => <View key={at} style={{ position: 'absolute', left: `${at}%`, top: -3, width: 2, height: 14, marginLeft: -1, borderRadius: 1, backgroundColor: colors.g100 }} />)}
      </View>
      <View style={{ height: 18 }}>
        {marks.map(([at, label]) => (
          <T key={at} w={600} size={12} color={trust >= at ? colors.l500 : colors.g300} style={{ position: 'absolute', left: `${at}%`, width: 80, marginLeft: -40, textAlign: 'center' }}>{label}</T>
        ))}
      </View>
    </View>
  );
}

function Row({ pos, name, p, gd, pts, me, head }: { pos: string; name: string; p: string; gd: string; pts: string; me?: boolean; head?: boolean }) {
  const c = head ? colors.g300 : me ? colors.l500 : colors.g100;
  const w = head ? 500 : me ? 700 : 500;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40, paddingHorizontal: 12, borderTopWidth: head ? 0 : 1, borderTopColor: colors.line, backgroundColor: me ? colors.l900 : 'transparent' }}>
      <T w={w} size={13} color={c} style={{ width: 18 }}>{pos}</T>
      <T w={w} size={14} color={c} style={{ flex: 1 }} numberOfLines={1}>{name}</T>
      <T w={w} size={13} color={c} style={{ width: 26, textAlign: 'right' }}>{p}</T>
      <T w={w} size={13} color={c} style={{ width: 34, textAlign: 'right' }}>{gd}</T>
      <T w={600} size={13} color={c} style={{ width: 30, textAlign: 'right' }}>{pts}</T>
    </View>
  );
}

/** Before the first offer: what is still missing. */
function Road() {
  const p = useGame(s => s.career)!.progress;
  const items = [
    { icon: 'oyuncu' as const, label: t('career.road.level'), have: p.level, need: DEFAULT_CONFIG.offerMinLevel },
    { icon: 'ball' as const, label: t('career.road.matches'), have: p.matches, need: DEFAULT_CONFIG.offerMinMatches },
    { icon: 'mahalle' as const, label: t('career.road.mahalle'), have: p.mahalleMatches, need: DEFAULT_CONFIG.offerMinMahalleMatches },
  ];
  return (
    <View style={{ gap: 16 }}>
      <Ico name="kulup" size={110} style={{ alignSelf: 'center' }} dim />
      <Bubble text={t('career.road.short')} />
      <View style={{ gap: 12 }}>
        {items.map(it => (
          <View key={it.label} accessible accessibilityLabel={`${it.label} ${Math.min(it.have, it.need)} / ${it.need}`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 20, backgroundColor: colors.s2 }}>
            <Ico name={it.icon} size={40} />
            <View style={{ flex: 1, gap: 8 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <T w={600} size={14}>{it.label}</T>
                <T w={600} size={14} color={it.have >= it.need ? colors.l500 : colors.g100}>{Math.min(it.have, it.need)} / {it.need}</T>
              </View>
              <Track value={Math.min(1, it.have / it.need)} />
            </View>
            {it.have >= it.need && <Icon name="check" size={20} color={colors.l600} />}
          </View>
        ))}
      </View>
      <Cta onPress={() => router.navigate('/mahalle')}>
        <Ico name="mahalle" size={30} /><T w={600} size={17} color={colors.ink}>{t('career.road.toMahalle')}</T>
      </Cta>
    </View>
  );
}
