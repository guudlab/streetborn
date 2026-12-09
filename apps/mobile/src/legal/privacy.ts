import type { Lang } from '../i18n/index.ts';

// The privacy policy shown at /gizlilik (in the app and at the public web URL the store
// listings link to). Keep it true to what the code collects: when ads (AdMob), purchases
// (RevenueCat) or analytics are added, this text changes in the same pull request.

/** Where players write about their data. */
export const PRIVACY_CONTACT: string | null = 'support@streetborn.app';

export type Policy = { updated: string; intro: string; sections: { title: string; body: string[] }[] };

export const PRIVACY: Record<Lang, Policy> = {
  tr: {
    updated: 'Son güncelleme: 5 Aralık 2026',
    intro: 'StreetBorn bir mobil futbol kariyer oyunu. Bu metin, oyunu oynarken hangi verilerin tutulduğunu, ne için kullanıldığını ve nasıl silebileceğini anlatır.',
    sections: [
      {
        title: 'Topladığımız veriler',
        body: [
          'Hesap: oyuna ilk girişte sana rastgele bir oyuncu kimliği verilir. Hesabını bağlarsan e-posta adresin ya da Apple veya Google hesap kimliğin de kaydedilir.',
          'Oyun verisi: takma adın, karakterinin görünümü, seviyen, yeteneklerin, maçların ve sonuçları, coin ve elmas hareketlerin, kupaların, kulüp sözleşmen, mahalle üyeliğin ve verdiğin tezahüratlar.',
          'Güvenlik: yaptığın ve hakkında yapılan şikayetler, engellediğin oyuncular ve hile kontrolü için tutulan maç kayıtları. Sunucu, giriş ve güvenlik için IP adresini ve tarayıcı ya da cihaz bilgisini teknik kayıtlarda kısa süre tutabilir.',
          'Cihazında kalanlar: oturumun ve ses tercihlerin yalnızca cihazında saklanır.',
          'Mahallenin haritadaki yeri: mahalle kaptanının seçtiği il ve ilçe. Kaptan isterse "Konumumu kullan" diyerek cihazının konumunu da verir. Konum yalnızca o anda, kaptan izin verirse okunur; tam nokta değil, yaklaşık 1 km\'lik bir alan olarak ve yalnızca mahalleye bağlı kaydedilir. Arka planda konum izlenmez. Kaptan konumu istediği an silebilir, yeri değiştirebilir ya da mahalleyi haritadan gizleyebilir. "Açık mahalle bul" ekranında, izin verirsen, yakınındaki açık mahalleleri göstermek için konumun bir kez okunur; yaklaşık 1 km\'lik alan olarak yalnızca o arama için gönderilir ve hiçbir yere kaydedilmez.',
          'Kaptan olmayan oyunculardan konum istenmez ve hiçbir oyuncunun kendi konumu saklanmaz.',
          'Cihazının rehberini, fotoğraflarını, kamerasını, mikrofonunu ya da reklam kimliğini toplamıyoruz.',
        ],
      },
      {
        title: 'Ne için kullanıyoruz',
        body: [
          'Oyunu çalıştırmak, ilerlemeni kaydetmek, mahalle ve lig özelliklerini sunmak, hileyi ve kötüye kullanımı önlemek için. Verilerini satmıyoruz ve reklam için kimseyle paylaşmıyoruz.',
        ],
      },
      {
        title: 'Diğer oyuncular ne görür',
        body: [
          'Takma adın, seviyen, karakterin, mahalle maç puanların ve haftalık derbi skorun mahallendeki oyunculara görünür. E-posta adresini kimse görmez.',
          'Mahallen haritadaysa adı, arması, seçilen il ve ilçesi, oyuncu sayısı ve ortalama seviyesi diğer oyunculara görünür. Mahallenin konumu varsa, konumu olan diğer mahallelerin oyuncuları sizi haritada yaklaşık 1 km\'lik alanınızın içinde bir noktada ve aranızdaki mesafeyle (en az 1 km) görür. Tam konum hiçbir zaman saklanmaz ve gösterilmez. Kadrodaki takma adlar ve seviyeler de görünür; aramayı kapatan oyuncuların adı gösterilmez. Kaptan mahalleyi haritadan gizleyebilir.',
        ],
      },
      {
        title: 'Verilerin nerede',
        body: [
          'Telefonda harita, iPhone\'da Apple Haritalar, Android\'de Google Haritalar ile çizilir. Haritayı açtığında bu hizmetler, harita görüntüsünü göndermek için baktığın bölgeyi ve cihazının IP adresini kendi gizlilik politikalarına göre işler. Onlara oyuncu kimliğin ya da mahallelerin listesi gönderilmez.',
          'Oyun sunucusu ve veritabanı Supabase altyapısında çalışır. Web sürümü Cloudflare üzerinden sunulur. Bu hizmetler verileri yalnızca oyunu çalıştırmak için işler.',
          'Elmas paketlerini telefonda App Store veya Google Play üzerinden satın alırsın. Satın almanı doğrulamak için RevenueCat, oyuncu kimliğini ve mağazanın satın alma kaydını (ürün, işlem numarası, fiyat, ülke) işler. Kart bilgilerin mağazada kalır; ne biz ne de RevenueCat onları görür.',
          'Uygulamaya reklam eklendiğinde bu metin, kullanılan hizmetlerle birlikte güncellenecek.',
        ],
      },
      {
        title: 'Ne kadar saklıyoruz',
        body: [
          'Hesabın durduğu sürece. Hesabını sildiğinde oyuncun ve tüm oyun verilerin hemen silinir. Mağaza iadeleri ve hile kontrolü için tutulan reklam ve satın alma kayıtları senin adın olmadan kalır.',
        ],
      },
      {
        title: 'Hakların ve hesap silme',
        body: [
          'KVKK ve GDPR kapsamında verilerine erişme, düzeltilmesini ve silinmesini isteme hakkın var. Hesabını istediğin an oyunda Profil > Hesabı sil adımından kendin silebilirsin.',
        ],
      },
    ],
  },
  en: {
    updated: 'Last updated: 5 December 2026',
    intro: 'StreetBorn is a mobile football career game. This page explains what data the game keeps while you play, what it is for, and how to delete it.',
    sections: [
      {
        title: 'What we collect',
        body: [
          'Account: the first time you play you get a random player ID. If you link your account, your email address or your Apple or Google account ID is stored too.',
          'Game data: your nickname, how your character looks, your level, skills, matches and results, coin and gem history, trophies, club contract, mahalle membership and the cheers you give.',
          'Safety: reports you make and reports about you, players you block, and match records kept to check for cheating. For sign-in and security, the server may briefly keep your IP address and browser or device details in its technical logs.',
          'On your device only: your session and sound settings.',
          'Your mahalle’s place on the map: the province and district its captain picks. The captain may also give the device’s location with “Use my location”. It is read only at that moment and only with the captain’s permission, and it is saved as an area of about 1 km, not a point, on the mahalle only. Location is never tracked in the background. The captain can delete the location at any time, change the place, or hide the mahalle from the map. On the “Find an open mahalle” screen, if you allow it, your location is read once to show the open mahalleler near you; it is sent as an area of about 1 km for that search only and is never saved.',
          'Players who are not captains are never asked for their location, and no player’s own location is stored.',
          'We do not collect your device’s contacts, photos, camera, microphone or advertising ID.',
        ],
      },
      {
        title: 'What we use it for',
        body: [
          'To run the game, save your progress, provide the mahalle and league features, and stop cheating and abuse. We do not sell your data or share it with anyone for advertising.',
        ],
      },
      {
        title: 'What other players see',
        body: [
          'Your nickname, level, character, mahalle match points and weekly derby score are visible to the players in your mahalle. Nobody sees your email address.',
          'If your mahalle is on the map, its name, crest, chosen province and district, number of players and average level are visible to other players. If it has a location, players of other mahalleler that have one see it on the map at a spot inside its area of about 1 km, with the distance between you (never less than 1 km). An exact location is never stored or shown. So are the nicknames and levels in its squad; players who turned search off are not named. The captain can hide the mahalle from the map.',
        ],
      },
      {
        title: 'Where your data is',
        body: [
          'On a phone the map is drawn by Apple Maps on iPhone and Google Maps on Android. When you open the map these services process the area you look at and your device’s IP address under their own privacy policies, in order to send the map image. They are not sent your player ID or the list of mahalleler.',
          'The game server and database run on Supabase. The web version is served by Cloudflare. These services process data only to run the game.',
          'You buy gem packs on your phone through the App Store or Google Play. To verify a purchase, RevenueCat processes your player ID and the store\'s purchase record (product, transaction ID, price, country). Your card details stay with the store; neither we nor RevenueCat see them.',
          'When ads are added to the app, this page will be updated with the services they use.',
        ],
      },
      {
        title: 'How long we keep it',
        body: [
          'For as long as your account exists. When you delete your account, your player and all game data are deleted at once. Ad and purchase records kept for store refunds and fraud checks remain without your name.',
        ],
      },
      {
        title: 'Your rights and deleting your account',
        body: [
          'Under KVKK and the GDPR you can ask to see, correct or delete your data. You can delete your account yourself at any time in the game under Profile > Delete account.',
        ],
      },
    ],
  },
};
