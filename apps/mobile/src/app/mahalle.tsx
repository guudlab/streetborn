import { DEFAULT_CONFIG } from '@streetborn/economy';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, Share, View } from 'react-native';

import { useGame } from '../game/store.ts';
import { liftBan, removeMember, setMahalleOpen, setYardimci, storedPlayerId, type MahalleInfo, type MahalleMember } from '../net/api.ts';
import { INVITE_BASE } from '../net/config.ts';
import { colors } from '../theme.ts';
import { Emblem } from '../ui/emblem.tsx';
import { Icon } from '../ui/Icon.tsx';
import { buzz, Cta, Ghost, H3, T } from '../ui/kit.tsx';
import { mahalleError, Shell } from '../ui/mahalle.tsx';
import { Amount, Ico, Tile } from '../ui/sade.tsx';
import { CevreCard } from '../ui/cevre.tsx';
import { LigCard } from '../ui/mahalle-lig.tsx';
import { SahaCard } from '../ui/saha.tsx';
import { TodayCard } from '../ui/mahalle-mac.tsx';
import { closeSheet, openSheet, SheetText, toast } from '../ui/overlay.tsx';
import { lang, t } from '../i18n/index.ts';
import { PressableScale } from '../ui/motion.tsx';

const MAX_UYE = DEFAULT_CONFIG.mahalle.maxMembers;
const BAN_DAYS = DEFAULT_CONFIG.mahalle.kickBanDays;

// The player's mahalle: today's match, the shared pitch, the map of the mahalleler around, the Mahalle Ligi group, squad, invite code and link, leave.

async function shareInvite(name: string, code: string) {
  const link = `${INVITE_BASE}/davet/${code}`;
  const message = t('mahalle.home.shareText', { name, link });
  try {
    await Share.share({ message });
  } catch {
    // Desktop browsers have no share sheet: copy the text instead.
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(message).then(() => toast(t('mahalle.home.copied'), 'success'), () => {});
    }
  }
}

const memberName = (m: { nick: string | null }) => m.nick ?? t('mahalle.home.newPlayer');

/** Runs a captain's action, refreshes the mahalle, and says how it went. */
async function act(run: () => Promise<unknown>, done: string) {
  try {
    await run();
    toast(done, 'success');
  } catch (e) {
    toast(mahalleError(e), 'error');
  }
  await useGame.getState().refreshMahalle();
}

function confirmRemove(m: MahalleMember, byCaptain: boolean) {
  const name = memberName(m);
  openSheet(
    <>
      <H3 numberOfLines={2}>{t('mahalle.manage.removeTitle', { name })}</H3>
      <SheetText>{t(byCaptain ? 'mahalle.manage.removeText' : 'mahalle.manage.removeTextYardimci', { days: BAN_DAYS })}</SheetText>
      <Cta onPress={() => { closeSheet(); void act(() => removeMember(m.playerId), t('mahalle.manage.removed', { name })); }}>{t('mahalle.manage.remove')}</Cta>
      <Ghost onPress={closeSheet}>{t('common.cancel')}</Ghost>
    </>,
  );
}

/** The captain's (and the yardımcı's) menu for a member: profile, vice captain, remove. */
function openMemberMenu(mahalle: MahalleInfo, m: MahalleMember, me: string) {
  const name = memberName(m);
  const captain = mahalle.captainId === me;
  const isYardimci = mahalle.yardimciId === m.playerId;
  const canRemove = m.playerId !== mahalle.captainId && !(isYardimci && !captain);
  openSheet(
    <>
      <H3 numberOfLines={1}>{name}</H3>
      <Ghost onPress={() => { closeSheet(); router.push({ pathname: '/oyuncu', params: { id: m.playerId } }); }}>{t('mahalle.manage.profile')}</Ghost>
      {captain && (
        <Ghost onPress={() => {
          closeSheet();
          void act(() => setYardimci(isYardimci ? null : m.playerId), t(isYardimci ? 'mahalle.manage.yardimciDropped' : 'mahalle.manage.yardimciSet', { name }));
        }}>{t(isYardimci ? 'mahalle.manage.dropYardimci' : 'mahalle.manage.makeYardimci')}</Ghost>
      )}
      {canRemove && (
        <Ghost onPress={() => { closeSheet(); setTimeout(() => confirmRemove(m, captain), 250); }}>
          <T w={600} size={17} color={colors.bad}>{t('mahalle.manage.remove')}</T>
        </Ghost>
      )}
      <Ghost onPress={closeSheet}>{t('common.cancel')}</Ghost>
    </>,
  );
}

function openBanList(mahalle: MahalleInfo, captain: boolean) {
  const list = mahalle.engelli ?? [];
  const date = (iso: string) => new Date(iso).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'long' });
  openSheet(
    <>
      <H3>{t('mahalle.manage.banned', { n: list.length })}</H3>
      <SheetText>{t('mahalle.manage.bannedSub')}</SheetText>
      {list.map((b) => (
        <View key={b.playerId} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T w={600} size={16} numberOfLines={1}>{memberName(b)}</T>
            <T w={500} size={13} color={colors.g300}>{t('mahalle.manage.until', { date: date(b.until) })}</T>
          </View>
          {captain && (
            <PressableScale accessibilityRole="button" accessibilityLabel={`${t('mahalle.manage.lift')}: ${memberName(b)}`} hitSlop={6}
              onPress={() => { closeSheet(); void act(() => liftBan(b.playerId), t('mahalle.manage.lifted')); }}
              style={{ minHeight: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: colors.s3, alignItems: 'center', justifyContent: 'center' }}>
              <T w={600} size={14} color={colors.l500}>{t('mahalle.manage.lift')}</T>
            </PressableScale>
          )}
        </View>
      ))}
      <Ghost onPress={closeSheet}>{t('common.cancel')}</Ghost>
    </>,
  );
}

export default function Mahalle() {
  const mahalle = useGame(s => s.mahalle);
  const leave = useGame(s => s.leaveMahalle);
  const refresh = useGame(s => s.refreshMahalle);
  const blocked = useGame(s => s.blocked);
  const today = useGame(s => s.mahalleToday?.me);
  // Today's card knows who we are; the stored id covers the moment before it loads.
  const [stored, setStored] = useState<string | null>(null);
  useEffect(() => { void storedPlayerId().then(setStored, () => {}); }, []);
  const me = today ?? stored;
  // The switch moves at once; a refused change snaps back when the mahalle reloads.
  const [openDraft, setOpenDraft] = useState<boolean | null>(null);
  useEffect(() => { void refresh(); }, [refresh]);
  const pull = useCallback(() => Promise.all([refresh(), useGame.getState().refreshMahalleToday(), useGame.getState().refreshMeydanlar()]), [refresh]);
  if (!mahalle) return null;

  const members = mahalle.members;
  const free = Math.max(0, MAX_UYE - members.length);
  const captain = !!me && mahalle.captainId === me;
  const manager = captain || (!!me && mahalle.yardimciId === me);
  const isOpen = openDraft ?? mahalle.isOpen;
  const bans = mahalle.engelli ?? [];

  function setOpen(v: boolean) {
    if (v === isOpen) return;
    setOpenDraft(v);
    setMahalleOpen(v)
      .catch((e) => toast(mahalleError(e), 'error'))
      .finally(() => void refresh().then(() => setOpenDraft(null)));
  }

  function confirmLeave() {
    openSheet(
      <>
        <H3>{t('mahalle.home.leaveTitle')}</H3>
        <SheetText>{t('mahalle.home.leaveText')}</SheetText>
        <Cta onPress={() => { closeSheet(); leave().catch(() => toast(t('mahalle.err.generic'), 'error')); }}>{t('mahalle.home.leaveYes')}</Cta>
        <Ghost onPress={closeSheet}>{t('common.cancel')}</Ghost>
      </>,
    );
  }

  const share = () => void shareInvite(mahalle.name, mahalle.code);

  return (
    <Shell
      title={mahalle.name} onRefresh={pull}
      right={free > 0 ? (
        <PressableScale accessibilityRole="button" accessibilityLabel={t('mahalle.home.share')} onPress={share} hitSlop={6}
          style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
          <Ico name="davet" size={34} />
        </PressableScale>
      ) : undefined}
    >
      <View style={{ alignItems: 'center', marginTop: -6 }}>
        <Emblem shape={mahalle.emblem} color={mahalle.color} name={mahalle.name} size={72} />
      </View>

      <TodayCard />

      <SahaCard />

      <CevreCard />

      <LigCard />

      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Amount icon="oyuncu" size={24}>{members.length} / {MAX_UYE}</Amount>
          <Icon name={isOpen ? 'city' : 'lock'} size={18} color={colors.g300} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {members.map((m) => {
            const nick = blocked.includes(m.playerId) ? t('report.blockedName') : (m.nick ?? t('mahalle.home.newPlayer'));
            const isCaptain = m.playerId === mahalle.captainId;
            const isYardimci = m.playerId === mahalle.yardimciId;
            const role = isCaptain ? `, ${t('mahalle.home.captain')}` : isYardimci ? `, ${t('mahalle.manage.yardimci')}` : '';
            return (
              <PressableScale
                key={m.playerId} disabled={m.playerId === me}
                onPress={() => (manager && me ? openMemberMenu(mahalle, m, me) : router.push({ pathname: '/oyuncu', params: { id: m.playerId } }))}
                accessibilityRole="button" accessibilityLabel={`${nick}, ${t('mahalle.home.level', { n: m.level })}${role}`}
                style={{ width: '31%', flexGrow: 1, alignItems: 'center', gap: 4, paddingVertical: 12, borderRadius: 16, backgroundColor: colors.s2 }}
              >
                <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: m.playerId === me ? colors.l900 : colors.s3, alignItems: 'center', justifyContent: 'center' }}>
                  <T w={600} size={14} color={m.playerId === me ? colors.l500 : colors.g100}>{(m.nick ?? '?').slice(0, 2).toLocaleUpperCase('tr')}</T>
                  {isCaptain && <View style={{ position: 'absolute', top: -4, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.l600, alignItems: 'center', justifyContent: 'center' }}><Icon name="star" size={12} color={colors.ink} /></View>}
                  {isYardimci && <View style={{ position: 'absolute', top: -4, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.s1, borderWidth: 1.5, borderColor: colors.l600, alignItems: 'center', justifyContent: 'center' }}><Icon name="star" size={11} color={colors.l500} /></View>}
                </View>
                <T w={600} size={13} numberOfLines={1} style={{ maxWidth: '90%' }}>{nick}</T>
                <T w={600} size={12} color={colors.g300}>{t('mahalle.home.level', { n: m.level })}</T>
              </PressableScale>
            );
          })}
          {free > 0 && (
            <PressableScale
              accessibilityRole="button" accessibilityLabel={t('mahalle.home.share')} onPress={share}
              style={{ width: '31%', flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 12, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.g400 }}
            >
              <Icon name="plus" size={24} color={colors.g200} />
              <T w={600} size={13} color={colors.g200}>{t('mahalle.invite.free', { n: free })}</T>
            </PressableScale>
          )}
        </View>
      </View>

      {captain && (
        <View style={{ gap: 8 }}>
          <T w={600} size={15} color={colors.g200}>{t('mahalle.manage.who')}</T>
          <View accessibilityRole="radiogroup" accessibilityLabel={t('mahalle.manage.who')} style={{ flexDirection: 'row', gap: 8 }}>
            {([[false, 'mahalle.create.invite', 'davet'], [true, 'mahalle.create.public', 'mahalleBul']] as const).map(([v, k, icon]) => (
              <Tile key={k} row role="radio" selected={isOpen === v} label={t(k)} onPress={() => setOpen(v)} style={{ flex: 1, minHeight: 60, gap: 8 }}>
                <Ico name={icon} size={36} />
                <T w={600} size={15}>{t(k)}</T>
              </Tile>
            ))}
          </View>
          <T w={500} size={13} color={colors.g300}>{t(isOpen ? 'mahalle.manage.openOn' : 'mahalle.manage.openOff')}</T>
        </View>
      )}

      {manager && bans.length > 0 && (
        <PressableScale
          accessibilityRole="button" accessibilityLabel={t('mahalle.manage.banned', { n: bans.length })} onPress={() => { buzz(); openBanList(mahalle, captain); }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, borderRadius: 16, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line }}
        >
          <Icon name="lock" size={22} color={colors.g200} />
          <T w={600} size={16} style={{ flex: 1 }}>{t('mahalle.manage.banned', { n: bans.length })}</T>
          <Icon name="chev" size={18} color={colors.g300} />
        </PressableScale>
      )}

      {free > 0 && (
        <PressableScale accessibilityRole="button" accessibilityLabel={`${t('mahalle.home.code')} ${mahalle.code}. ${t('mahalle.home.share')}`} onPress={share}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 20, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.l900 }}>
          <Ico name="anahtar" size={40} />
          <T w={600} size={26} style={{ flex: 1, letterSpacing: 5 }}>{mahalle.code}</T>
          <Icon name="share" size={22} color={colors.l600} />
        </PressableScale>
      )}

      <PressableScale
        accessibilityRole="button" accessibilityLabel={t('player.search')} onPress={() => { buzz(); router.push('/oyuncu-ara'); }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, borderRadius: 16, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line }}
      >
        <Ico name="oyuncu" size={32} />
        <T w={600} size={16} style={{ flex: 1 }}>{t('player.search')}</T>
        <Icon name="chev" size={18} color={colors.g300} />
      </PressableScale>

      <PressableScale accessibilityRole="button" onPress={confirmLeave} hitSlop={8} style={{ alignSelf: 'center', minHeight: 44, justifyContent: 'center' }}>
        <T w={600} size={14} color={colors.g300}>{t('mahalle.home.leave')}</T>
      </PressableScale>
    </Shell>
  );
}
