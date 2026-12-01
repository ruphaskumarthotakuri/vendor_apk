import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, setToken } from '../api';
import { Lang, strings } from '../i18n';
import { colors } from '../theme';

export function LoginScreen({
  lang, onToggleLang, onSuccess,
}: {
  lang: Lang;
  onToggleLang: () => void;
  onSuccess: (user: any) => void;
}) {
  const t = strings[lang];
  const [registering, setRegistering] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (loading) return;
    setError('');
    if (!email.trim() || !password || (registering && password.length < 8)) {
      setError(registering ? t.registrationHint : t.credentialsRequired);
      return;
    }
    setLoading(true);
    try {
      const action = registering ? 'register' : 'login';
      const { token, user } = await api<{ token: string; user: any }>(`/auth/customer/${action}`, {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      await setToken(token);
      onSuccess(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.signInFailed);
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.panel}>
          <View style={styles.header}>
            <Text style={styles.brand}>{t.brand}</Text>
            <Pressable accessibilityRole="button" onPress={onToggleLang} style={styles.langPill}>
              <Text style={styles.link}>{lang === 'en' ? 'తెలుగు' : 'English'}</Text>
            </Pressable>
          </View>
          <Text accessibilityRole="header" style={styles.title}>{registering ? t.createAccount : t.signIn}</Text>
          <Text style={styles.subtitle}>{t.tagline}</Text>
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

          <Text style={styles.label}>{t.email}</Text>
          <TextInput
            accessibilityLabel={t.email}
            style={styles.input}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            editable={!loading}
            value={email}
            onChangeText={setEmail}
            maxLength={254}
          />

          <View style={styles.passwordRow}>
            <Text style={styles.label}>{t.password}</Text>
            <Pressable accessibilityRole="button" onPress={() => setShowPassword(value => !value)} hitSlop={8}>
              <Text style={styles.link}>{showPassword ? t.hidePassword : t.showPassword}</Text>
            </Pressable>
          </View>
          <TextInput
            accessibilityLabel={t.password}
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={registering ? 'new-password' : 'current-password'}
            secureTextEntry={!showPassword}
            editable={!loading}
            value={password}
            onChangeText={setPassword}
            onSubmitEditing={submit}
            returnKeyType="go"
            maxLength={128}
          />
          <Pressable accessibilityRole="button" style={[styles.button, loading && styles.disabled]} onPress={submit} disabled={loading}>
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>{registering ? t.createAccount : t.signIn}</Text>}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={loading}
            style={styles.switchMode}
            onPress={() => { setRegistering(value => !value); setShowPassword(false); setError(''); }}
          >
            <Text style={styles.link}>{registering ? t.backToSignIn : t.createAccount}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.greenDark },
  content: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 48 },
  panel: { width: '100%', maxWidth: 440, backgroundColor: colors.surface, borderRadius: 22, padding: 24 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 24 },
  brand: { color: colors.greenDark, fontSize: 20, fontWeight: '800', flexShrink: 1 },
  langPill: { paddingHorizontal: 12, minHeight: 44, justifyContent: 'center', backgroundColor: colors.greenSoft, borderRadius: 22 },
  title: { color: colors.text, fontSize: 30, fontWeight: '800' },
  subtitle: { color: colors.muted, fontSize: 15, lineHeight: 21, marginTop: 6, marginBottom: 24 },
  label: { color: colors.text, fontWeight: '700', fontSize: 14 },
  input: { minHeight: 52, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 14, fontSize: 16, color: colors.text, backgroundColor: colors.bg, marginTop: 8, marginBottom: 16 },
  passwordRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  button: { backgroundColor: colors.green, minHeight: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  disabled: { opacity: 0.6 },
  error: { backgroundColor: colors.redSoft, color: colors.red, padding: 12, borderRadius: 10, marginBottom: 16, fontSize: 14 },
  switchMode: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  link: { color: colors.greenDark, fontWeight: '700', textAlign: 'center' },
});
