import { Image, Platform, StyleSheet, Text, View } from 'react-native';
import { SvgUri } from 'react-native-svg';
import { resolveImageUrl } from '../api';
import { colors } from '../theme';

export function ProductImage({ uri, size = 84 }: { uri?: string; size?: number }) {
  const full = resolveImageUrl(uri);
  if (!full) {
    return (
      <View style={[styles.placeholder, { width: size, height: size }]}>
        <Text style={styles.placeholderText}>GB</Text>
      </View>
    );
  }

  if (Platform.OS !== 'web' && full.toLowerCase().endsWith('.svg')) {
    return (
      <View style={[styles.wrap, { width: size, height: size }]}>
        <SvgUri uri={full} width={size} height={size} />
      </View>
    );
  }

  return <Image source={{ uri: full }} style={[styles.img, { width: size, height: size }]} resizeMode="cover" />;
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: colors.surfaceAlt,
  },
  img: {
    borderRadius: 12,
    backgroundColor: colors.surfaceAlt,
  },
  placeholder: {
    borderRadius: 12,
    backgroundColor: colors.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholderText: {
    color: colors.green,
    fontWeight: '800',
    fontSize: 18,
  },
});
