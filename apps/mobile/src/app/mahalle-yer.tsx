import { ILLER, IL_DISI } from '@streetborn/economy';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { TextInput, View } from 'react-native';

import { useGame } from '../game/store.ts';
import { t, type Key } from '../i18n/index.ts';
import { ApiError, clearMahalleKonum, loadYerSayim, setMahalleGizli, setMahalleYer } from '../net/api.ts';
import { konumAl } from '../net/konum.ts';
import { colors, MAX_FONT_SCALE, radius } from '../theme.ts';
import { Icon } from '../ui/Icon.tsx';
import { buzz, Caps, Cta, T } from '../ui/kit.tsx';
import { Shell } from '../ui/mahalle.tsx';
import { PressableScale } from '../ui/motion.tsx';
import { toast } from '../ui/overlay.tsx';
import { Bubble } from '../ui/sade.tsx';
import { EmptyState } from '../ui/states.tsx';

// The captain places the mahalle on the map. With the device's location (asked here, once,
// and kept as a cell of about a kilometre) the map also shows the mahalleler nearby; the
// province and district are filled in from it when the device can name them. Without the
// permission the captain picks a province and one of its districts from the list, as before.

const fold = (s: string) => s.toLocaleLowerCase('tr');

export default function MahalleYer() {
  const mahalle = useGame(s => s.mahalle);
  const me = useGame(s => s.mahalleToday?.me);
  const refresh = useGame(s => s.refreshMahalle);
  const [il, setIl] = useState<number | null>(mahalle?.il ?? null);
  const [ilce, setIlce] = useState<string | null>(mahalle?.ilce ?? null);
  const [q, setQ] = useState('');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [hidden, setHidden] = useState(!!mahalle?.haritaGizli);
  // A location read in this visit, not saved yet.
  const [konum, setKonum] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    setCounts({});
    if (il === null || il === IL_DISI) return;
    let live = true;
    loadYerSayim(il).then(c => { if (live) setCounts(c); }, () => {});
    return () => { live = false; };
  }, [il]);

  const iller = useMemo(() => {
    const text = fold(q.trim());
    return text ? ILLER.filter(x => fold(x.ad).includes(text)) : ILLER;
  }, [q]);

  if (!mahalle) return null;
  const captain = !!me && mahalle.captainId === me;
  const placed = mahalle.il !== null && mahalle.il !== undefined;
  const province = il !== null && il !== IL_DISI ? ILLER[il - 1] ?? null : null;
  const ready = il === IL_DISI || (province !== null && ilce !== null && province.ilceler.includes(ilce));
  const changed = ready && (konum !== null || il !== mahalle.il || (il === IL_DISI ? '' : ilce) !== mahalle.ilce);
  const hasKonum = konum !== null || !!mahalle.konum;

  async function locate() {
    if (locating) return;
    setLocating(true);
    const r = await konumAl();
    setLocating(false);
    if (!r.ok) {
      toast(t(`yer.konum.${r.reason}` as Key), 'error');
      return;
    }
    buzz('success');
    setKonum({ lat: r.konum.lat, lng: r.konum.lng });
    if (r.konum.il !== null) { setIl(r.konum.il); setIlce(r.konum.ilce); setQ(''); }
  }

  async function removeKonum() {
    if (konum !== null) { setKonum(null); return; }
    try {
      await clearMahalleKonum();
      await refresh();
      toast(t('yer.konum.removed'), 'success');
    } catch {
      toast(t('mahalle.err.generic'), 'error');
    }
  }

  async function save() {
    if (!ready || il === null || saving) return;
    setSaving(true);
    try {
      await setMahalleYer(il, il === IL_DISI ? '' : ilce!, konum ?? undefined);
      await refresh();
      buzz('success');
      toast(t('yer.saved'), 'success');
      if (router.canGoBack()) router.back(); else router.replace('/cevre');
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      toast(t((code === 'too_soon' ? 'yer.err.too_soon' : code === 'not_captain' ? 'yer.err.not_captain' : code === 'bad_location' ? 'yer.err.bad_location' : 'mahalle.err.generic') as Key), 'error');
    } finally {
      setSaving(false);
    }
  }

  async function toggleHidden() {
    const next = !hidden;
    setHidden(next);
    try {
      await setMahalleGizli(next);
      await refresh();
    } catch {
      setHidden(!next);
      toast(t('mahalle.err.generic'), 'error');
    }
  }

  if (!captain) {
    return <Shell title={t('yer.title')}><EmptyState icon="mahalleBul" text={t('cevre.empty.member')} /></Shell>;
  }

  return (
    <Shell
      title={t('yer.title')}
      footer={<Cta onPress={() => void save()} busy={saving} off={!changed} disabled={!changed}>{t('yer.cta')}</Cta>}
    >
      <Bubble text={t('yer.line')} />

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingLeft: 16, paddingRight: 8, paddingVertical: 12, borderRadius: radius.card, backgroundColor: colors.s1, borderWidth: 1, borderColor: hasKonum ? colors.l600 : colors.line }}>
        <Icon name="pin" size={22} color={hasKonum ? colors.l600 : colors.g200} />
        <View style={{ flex: 1, gap: 2 }}>
          <T w={600} size={15}>{t(hasKonum ? 'yer.konum.on' : 'yer.konum.title')}</T>
          <T w={500} size={13} color={colors.g300} style={{ lineHeight: 18 }}>
            {t(konum !== null ? (ready ? 'yer.konum.pending' : 'yer.konum.pick') : hasKonum ? 'yer.konum.onNote' : 'yer.konum.note')}
          </T>
        </View>
        <PressableScale
          accessibilityRole="button" accessibilityState={{ busy: locating }} disabled={locating} hitSlop={6}
          onPress={() => { buzz('select'); void (hasKonum ? removeKonum() : locate()); }}
          style={{ minHeight: 44, minWidth: 64, paddingHorizontal: 14, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: hasKonum ? 'transparent' : colors.s3, opacity: locating ? 0.5 : 1 }}
        >
          <T w={600} size={14} color={hasKonum ? colors.g200 : colors.g100}>{t(locating ? 'yer.konum.busy' : hasKonum ? 'yer.konum.remove' : 'yer.konum.use')}</T>
        </PressableScale>
      </View>

      {province === null && il !== IL_DISI ? (
        <View style={{ gap: 12 }}>
          <View style={{ height: 52, borderRadius: radius.md, backgroundColor: colors.s2, borderWidth: 1, borderColor: colors.line, justifyContent: 'center', paddingHorizontal: 14 }}>
            <TextInput maxFontSizeMultiplier={MAX_FONT_SCALE}
              value={q} onChangeText={setQ} autoCorrect={false} spellCheck={false} autoCapitalize="none" autoComplete="off" textContentType="none" maxLength={20} returnKeyType="search"
              placeholder={t('yer.search')} placeholderTextColor={colors.g400} selectionColor={colors.l600} accessibilityLabel={t('yer.search')}
              style={{ color: colors.g100, fontFamily: 'Inter_500Medium', fontSize: 17, letterSpacing: 0, outlineStyle: 'none' } as object}
            />
          </View>
          <List>
            {iller.map((x, i) => <Row key={x.plaka} first={i === 0} label={x.ad} onPress={() => { setIl(x.plaka); setIlce(null); setQ(''); }} chevron />)}
            {q.trim() === '' && <Row label={t('yer.abroad')} onPress={() => { setIl(IL_DISI); setIlce(''); }} />}
          </List>
          {iller.length === 0 && <T w={500} size={14} color={colors.g200}>{t('yer.noHit')}</T>}
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          <View style={{ gap: 8 }}>
            <Caps>{t('yer.il')}</Caps>
            <List>
              <Row first label={province ? province.ad : t('yer.abroad')} right={<T w={600} size={14} color={colors.g200}>{t('yer.change')}</T>} onPress={() => { setIl(null); setIlce(null); }} />
            </List>
          </View>
          {province && (
            <View style={{ gap: 8 }}>
              <Caps>{t('yer.ilce')}</Caps>
              <List>
                {province.ilceler.map((name, i) => (
                  <Row
                    key={name} first={i === 0} label={name} selected={ilce === name} onPress={() => setIlce(name)}
                    right={counts[name] ? <T w={500} size={13} color={colors.g300}>{t('yer.count', { n: counts[name]! })}</T> : undefined}
                  />
                ))}
              </List>
            </View>
          )}
        </View>
      )}

      {placed && (
        <PressableScale
          accessibilityRole="switch" accessibilityLabel={t('yer.visible')} accessibilityState={{ checked: !hidden }} onPress={() => { buzz('select'); void toggleHidden(); }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 16, paddingVertical: 12, borderRadius: radius.card, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <T w={600} size={15}>{t('yer.visible')}</T>
            <T w={500} size={13} color={colors.g300} style={{ lineHeight: 18 }}>{t('yer.visibleNote')}</T>
          </View>
          <View style={{ width: 44, height: 26, borderRadius: 13, backgroundColor: hidden ? colors.s3 : colors.l600, justifyContent: 'center', paddingHorizontal: 3 }}>
            <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: hidden ? colors.g100 : colors.ink, alignSelf: hidden ? 'flex-start' : 'flex-end' }} />
          </View>
        </PressableScale>
      )}

      <T w={500} size={13} color={colors.g300} style={{ lineHeight: 18 }}>{t('yer.note')}</T>
    </Shell>
  );
}

function List({ children }: { children: React.ReactNode }) {
  return <View style={{ borderRadius: radius.card, backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' }}>{children}</View>;
}

function Row({ label, onPress, first, selected, chevron, right }: { label: string; onPress(): void; first?: boolean; selected?: boolean; chevron?: boolean; right?: React.ReactNode }) {
  return (
    <View>
      {!first && <View style={{ height: 1, backgroundColor: colors.line, marginLeft: 16 }} />}
      <PressableScale
        to={0.99} accessibilityRole={selected === undefined ? 'button' : 'radio'} accessibilityState={selected === undefined ? undefined : { selected }} accessibilityLabel={label}
        onPress={() => { buzz('select'); onPress(); }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 16, backgroundColor: selected ? colors.s3 : 'transparent' }}
      >
        <T w={600} size={16} numberOfLines={1} style={{ flex: 1 }}>{label}</T>
        {right}
        {selected && <Icon name="check" size={20} color={colors.l600} />}
        {chevron && <Icon name="chev" size={18} color={colors.g300} />}
      </PressableScale>
    </View>
  );
}
