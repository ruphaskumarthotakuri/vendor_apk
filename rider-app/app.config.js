const { withAndroidManifest } = require('expo/config-plugins');

function localHttp(config) {
  return withAndroidManifest(config, options => {
    options.modResults.manifest.application[0].$['android:usesCleartextTraffic'] = 'true';
    return options;
  });
}

module.exports = {
  name: 'GramBasket Rider',
  slug: 'grambasket-rider',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  android: {
    package: 'com.grambasket.rider',
    blockedPermissions: [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
    ...(process.env.GOOGLE_SERVICES_JSON && { googleServicesFile: process.env.GOOGLE_SERVICES_JSON }),
  },
  plugins: [
    ['expo-location', { isAndroidBackgroundLocationEnabled: true, isAndroidForegroundServiceEnabled: true }],
    'expo-secure-store',
    'expo-notifications',
    ...(process.env.RIDER_ALLOW_LOCAL_HTTP === '1' ? [localHttp] : []),
  ],
  extra: { eas: { projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID } },
};
