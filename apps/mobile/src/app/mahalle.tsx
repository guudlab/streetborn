import { DEFAULT_CONFIG } from '@streetborn/economy';
import { router } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { Platform, Share, View } from 'react-native';

import { useGame } from '../game/store.ts';
import { INVITE_BASE } from '../net/config.ts';
import { colors } from '../theme.ts';
import { Emblem } from '../ui/emblem.tsx';
import { Icon } from '../ui/Icon.tsx';
import { buzz, Cta, Ghost, H3, T } from '../ui/kit.tsx';
import { Shell } from '../ui/mahalle.tsx';
import { Amount, Ico } from '../ui/sade.tsx';
import { CevreCard } from '../ui/cevre.tsx';
import { LigCard } from '../ui/mahalle-lig.tsx';
import { SahaCard } from '../ui/saha.tsx';
import { TodayCard } from '../ui/mahalle-mac.tsx';
import { closeSheet, openSheet, SheetText, toast } from '../ui/overlay.tsx';
import { t } from '../i18n/index.ts';
import { PressableScale } from '../ui/motion.tsx';

const MAX_UYE = DEFAULT_CONFIG.mahalle.maxMembers;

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

export default function Mahalle() {
  const mahalle = useGame(s => s.mahalle);
  const leave = useGame(s => s.leaveMahalle);
  const refresh = useGame(s => s.refreshMahalle);
  const blocked = useGame(s => s.blocked);
  const me = useGame(s => s.mahalleToday?.me);
  useEffect(() => { void refresh(); }, [refresh]);
  const pull = useCallback(() => Promise.all([refresh(), useGame.getState().refreshMahalleToday(), useGame.getState().refreshMeydanlar()]), [refresh]);
  if (!mahalle) return null;

  const members = mahalle.members;
  const free = Math.max(0, 12 - members.length);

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
          <Icon name={mahalle.isOpen ? 'city' : 'lock'} size={18} color={colors.g300} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {members.map((m) => {
            const nick = blocked.includes(m.playerId) ? t('report.blockedName') : (m.nick ?? t('mahalle.home.newPlayer'));
            const captain = m.playerId === mahalle.captainId;
            return (
              <PressableScale
                key={m.playerId} disabled={m.playerId === me} onPress={() => router.push({ pathname: '/oyuncu', params: { id: m.playerId } })}
                accessibilityRole="button" accessibilityLabel={`${nick}, ${t('mahalle.home.level', { n: m.level })}${captain ? `, ${t('mahalle.home.captain')}` : ''}`}
                style={{ width: '31%', flexGrow: 1, alignItems: 'center', gap: 4, paddingVertical: 12, borderRadius: 16, backgroundColor: colors.s2 }}
              >
                <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: m.playerId === me ? colors.l900 : colors.s3, alignItems: 'center', justifyContent: 'center' }}>
                  <T w={600} size={14} color={m.playerId === me ? colors.l500 : colors.g100}>{(m.nick ?? '?').slice(0, 2).toLocaleUpperCase('tr')}</T>
                  {captain && <View style={{ position: 'absolute', top: -4, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.l600, alignItems: 'center', justifyContent: 'center' }}><Icon name="star" size={12} color={colors.ink} /></View>}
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
