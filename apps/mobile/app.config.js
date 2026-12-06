// The web base path is "/streetborn" (app.json default) for GitHub Pages.
// Netlify and Cloudflare serve the app from the domain root, so their builds
// (NETLIFY=true, CF_PAGES=1 or WORKERS_CI=1) use "".
// EXPO_BASE_URL, when set, overrides both.
module.exports = ({ config }) => ({
  ...config,
  ios: {
    ...config.ios,
    // Placeholder until the store bundle id is decided; the sideload workflow
    // (ios-sideload.yml) lets Sideloadly rewrite it for a free Apple ID.
    bundleIdentifier: process.env.IOS_BUNDLE_ID ?? 'com.guudlab.streetborn',
    // Each sideload build gets its own build number (the workflow run number). iOS keeps the
    // launch screen of an installed app cached and only redraws it for a new build, so with a
    // fixed number an update kept showing the previous splash.
    ...(process.env.IOS_BUILD_NUMBER ? { buildNumber: process.env.IOS_BUILD_NUMBER } : {}),
  },
  android: {
    ...config.android,
    // Kaan, 2026-10-31. The Play Store never lets an app change it after the first upload.
    package: 'com.guudlab.streetborn',
  },
  // The real map: Apple Maps on iOS needs no key. Google Maps on Android needs one (Maps SDK
  // for Android, restricted to the package); without it the app keeps the drawn map there.
  plugins: [...(config.plugins ?? []), ['react-native-maps', { androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_ANDROID_KEY }]],
  extra: { ...config.extra, androidMaps: !!process.env.GOOGLE_MAPS_ANDROID_KEY },
  experiments: {
    ...config.experiments,
    baseUrl:
      process.env.EXPO_BASE_URL ??
      (process.env.NETLIFY === 'true' || process.env.CF_PAGES === '1' || process.env.WORKERS_CI === '1' ? '' : config.experiments?.baseUrl),
  },
});
