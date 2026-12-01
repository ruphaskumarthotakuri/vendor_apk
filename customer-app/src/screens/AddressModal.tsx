import * as Location from 'expo-location';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '../api';
import { Lang, strings } from '../i18n';
import { colors } from '../theme';

export function AddressModal({
  visible,
  lang,
  addresses,
  selectedId,
  onSelect,
  onRefresh,
  onClose,
}: {
  visible: boolean;
  lang: Lang;
  addresses: any[];
  selectedId: string | null;
  onSelect: (addr: any) => void;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}) {
  const t = strings[lang];
  const [label, setLabel] = useState('Home');
  const [line1, setLine1] = useState('');
  const [landmark, setLandmark] = useState('');
  const [phone, setPhone] = useState('');
  const [instructions, setInstructions] = useState('');
  const [lng, setLng] = useState('79.1310');
  const [lat, setLat] = useState('18.4400');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function useGps() {
    setError('');
    setBusy(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        throw new Error('Location permission denied. You can adjust the pin manually below.');
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setLng(pos.coords.longitude.toFixed(5));
      setLat(pos.coords.latitude.toFixed(5));
      setNotice('GPS coordinates captured.');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function nudgePin(dLng: number, dLat: number) {
    setLng((Number(lng || 79.131) + dLng).toFixed(5));
    setLat((Number(lat || 18.44) + dLat).toFixed(5));
  }

  async function saveAddress() {
    if (!line1.trim()) {
      setError('Enter house/street & village name.');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await api<{ address: any }>('/customer/addresses', {
        method: 'POST',
        body: JSON.stringify({
          label,
          line1,
          landmark,
          phone: phone.trim() || undefined,
          instructions: instructions.trim() || undefined,
          coordinates: [Number(lng), Number(lat)],
          isDefault: addresses.length === 0,
        }),
      });
      await onRefresh();
      onSelect(res.address);
      setLine1(''); setLandmark(''); setPhone(''); setInstructions('');
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitCoverageRequest() {
    setBusy(true); setError(''); setNotice('');
    try {
      await api('/customer/coverage-requests', {
        method: 'POST',
        body: JSON.stringify({
          villageName: line1 || 'My Village',
          landmark,
          coordinates: [Number(lng), Number(lat)],
        }),
      });
      setNotice('Coverage request submitted! We will notify you when we launch nearby.');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={styles.header}>
          <Text style={styles.title}>{t.savedAddresses}</Text>
          <Pressable onPress={onClose}><Text style={styles.closeText}>Close</Text></Pressable>
        </View>

        {error ? <Text style={styles.error}>{error}</Text> : null}
        {notice ? <Text style={styles.notice}>{notice}</Text> : null}

        {addresses.map(addr => (
          <Pressable
            key={addr._id}
            style={[styles.addrCard, selectedId === addr._id && styles.addrCardActive]}
            onPress={() => { onSelect(addr); onClose(); }}
          >
            <Text style={styles.addrLabel}>{addr.label}</Text>
            <Text style={styles.addrLine}>{addr.line1}</Text>
            {addr.landmark ? <Text style={styles.addrMeta}>Landmark: {addr.landmark}</Text> : null}
          </Pressable>
        ))}

        <View style={styles.formCard}>
          <Text style={styles.sectionTitle}>Add New Address & Pin</Text>
          <Pressable style={styles.gpsBtn} onPress={useGps} disabled={busy}>
            {busy ? <ActivityIndicator color={colors.green} /> : <Text style={styles.gpsText}>Use Current GPS Location</Text>}
          </Pressable>

          <Text style={styles.meta}>Manual Pin Adjustment (Lng / Lat)</Text>
          <View style={styles.row}>
            <TextInput style={[styles.input, { flex: 1 }]} value={lng} onChangeText={setLng} placeholder="Longitude" keyboardType="numeric" />
            <TextInput style={[styles.input, { flex: 1 }]} value={lat} onChangeText={setLat} placeholder="Latitude" keyboardType="numeric" />
          </View>
          <View style={styles.nudgeRow}>
            <Pressable style={styles.nudgeBtn} onPress={() => nudgePin(0, 0.002)}><Text>Pin N</Text></Pressable>
            <Pressable style={styles.nudgeBtn} onPress={() => nudgePin(0, -0.002)}><Text>Pin S</Text></Pressable>
            <Pressable style={styles.nudgeBtn} onPress={() => nudgePin(0.002, 0)}><Text>Pin E</Text></Pressable>
            <Pressable style={styles.nudgeBtn} onPress={() => nudgePin(-0.002, 0)}><Text>Pin W</Text></Pressable>
          </View>

          <TextInput style={styles.input} value={label} onChangeText={setLabel} placeholder="Label (Home / Farm)" />
          <TextInput style={styles.input} value={line1} onChangeText={setLine1} placeholder="House / Street / Village" />
          <TextInput style={styles.input} value={landmark} onChangeText={setLandmark} placeholder="Landmark (near temple, school…)" />
          <TextInput style={styles.input} value={phone} onChangeText={setPhone} placeholder={lang === 'te' ? 'డెలివరీ ఫోన్' : 'Delivery phone (optional)'} keyboardType="phone-pad" maxLength={16} />
          <TextInput style={styles.input} value={instructions} onChangeText={setInstructions} placeholder={lang === 'te' ? 'డెలివరీ సూచనలు' : 'Delivery instructions (optional)'} maxLength={240} />

          <Pressable style={styles.saveBtn} onPress={saveAddress} disabled={busy}>
            <Text style={styles.saveText}>Save & Deliver Here</Text>
          </Pressable>

          <Pressable style={styles.coverageBtn} onPress={submitCoverageRequest} disabled={busy}>
            <Text style={styles.coverageText}>{t.requestCoverage}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 24, marginBottom: 16 },
  title: { fontSize: 25, fontWeight: '800', color: colors.text, flexShrink: 1 },
  closeText: { color: colors.green, fontWeight: '700', fontSize: 15 },
  addrCard: { backgroundColor: colors.surface, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.border, marginBottom: 10 },
  addrCardActive: { borderColor: colors.green, backgroundColor: colors.greenSoft },
  addrLabel: { fontWeight: '700', fontSize: 15, color: colors.text },
  addrLine: { color: colors.text, marginTop: 2 },
  addrMeta: { color: colors.muted, fontSize: 12, marginTop: 2 },
  formCard: { backgroundColor: colors.surface, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.border, marginTop: 8 },
  sectionTitle: { fontSize: 16, fontWeight: '700', marginBottom: 10, color: colors.text },
  gpsBtn: { backgroundColor: colors.greenSoft, paddingVertical: 12, borderRadius: 10, alignItems: 'center', marginBottom: 12 },
  gpsText: { color: colors.green, fontWeight: '700' },
  meta: { fontSize: 12, color: colors.muted, marginBottom: 6 },
  row: { flexDirection: 'row', gap: 8 },
  nudgeRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  nudgeBtn: { flex: 1, minHeight: 44, backgroundColor: colors.surfaceAlt, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 10, color: colors.text, backgroundColor: colors.bg },
  saveBtn: { backgroundColor: colors.green, paddingVertical: 14, borderRadius: 12, alignItems: 'center', marginTop: 4 },
  saveText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  coverageBtn: { marginTop: 10, paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.green, alignItems: 'center' },
  coverageText: { color: colors.green, fontWeight: '700' },
  error: { backgroundColor: colors.redSoft, color: colors.red, padding: 10, borderRadius: 10, marginBottom: 10 },
  notice: { backgroundColor: colors.greenSoft, color: colors.green, padding: 10, borderRadius: 10, marginBottom: 10 },
});
