import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import { Audio } from 'expo-av';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

const STORAGE_KEY = 'traders-time-preferences-v1';
const DEFAULT_MINUTES = [14, 29, 44, 59];
const CHANNEL_ID = 'traders-time';

type Preferences = {
  enabled: boolean;
  minutes: number[];
  soundUri: string | null;
  soundName: string | null;
};

const DEFAULT_PREFERENCES: Preferences = {
  enabled: false,
  minutes: DEFAULT_MINUTES,
  soundUri: null,
  soundName: null,
};

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

function getNextAlert(minutes: number[], now = new Date()): Date | null {
  if (minutes.length === 0) return null;

  for (const minute of [...minutes].sort((a, b) => a - b)) {
    const candidate = new Date(now);
    candidate.setMinutes(minute, 0, 0);
    if (candidate.getTime() > now.getTime()) return candidate;
  }

  const nextHour = new Date(now);
  nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
  nextHour.setMinutes(Math.min(...minutes), 0, 0);
  return nextHour;
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatMinute(minute: number): string {
  return String(minute).padStart(2, '0');
}

async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Trading alerts',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'default',
      vibrationPattern: [0, 250, 150, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  }

  const current = await Notifications.getPermissionsAsync();
  const permission =
    current.granted || current.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
      ? current
      : await Notifications.requestPermissionsAsync();

  return (
    permission.granted ||
    permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
  );
}

async function scheduleHourlyAlerts(minutes: number[]): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync();
  for (const minute of [...minutes].sort((a, b) => a - b)) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Traders Time',
        body: `15-minute candle checkpoint — ${formatMinute(minute)} minutes past the hour.`,
        sound: 'default',
        data: { minute },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.CALENDAR,
        minute,
        repeats: true,
      },
    });
  }
}

export default function App() {
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(new Date());
  const [minuteInput, setMinuteInput] = useState('');
  const [minuteModalVisible, setMinuteModalVisible] = useState(false);
  const previewRef = useRef<Audio.Sound | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then(async (stored) => {
        if (!active) return;
        if (stored) {
          const parsed = JSON.parse(stored) as Partial<Preferences>;
          const restored: Preferences = {
            enabled: Boolean(parsed.enabled),
            minutes: Array.isArray(parsed.minutes)
              ? [...new Set(parsed.minutes.filter((value) => Number.isInteger(value) && value >= 0 && value <= 59))].sort((a, b) => a - b)
              : DEFAULT_MINUTES,
            soundUri: typeof parsed.soundUri === 'string' ? parsed.soundUri : null,
            soundName: typeof parsed.soundName === 'string' ? parsed.soundName : null,
          };
          if (restored.minutes.length === 0) restored.minutes = DEFAULT_MINUTES;
          setPreferences(restored);
          if (restored.enabled) {
            const permitted = await requestNotificationPermission();
            if (permitted) await scheduleHourlyAlerts(restored.minutes);
            else {
              restored.enabled = false;
              setPreferences(restored);
              await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(restored));
            }
          }
        }
      })
      .catch((error: unknown) => {
        Alert.alert('Could not load settings', String(error));
      })
      .finally(() => {
        if (active) setLoaded(true);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener(async () => {
      if (!preferences.soundUri) return;
      try {
        if (previewRef.current) {
          await previewRef.current.unloadAsync();
          previewRef.current = null;
        }
        const { sound } = await Audio.Sound.createAsync(
          { uri: preferences.soundUri },
          { shouldPlay: true, volume: 1 },
        );
        previewRef.current = sound;
      } catch (error) {
        Alert.alert('Could not play custom sound', String(error));
      }
    });
    return () => subscription.remove();
  }, [preferences.soundUri]);

  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(preferences)).catch((error: unknown) => {
      Alert.alert('Could not save settings', String(error));
    });
  }, [loaded, preferences]);

  const nextAlert = useMemo(() => getNextAlert(preferences.minutes, now), [preferences.minutes, now]);

  async function updateMinutes(minutes: number[]): Promise<void> {
    const updated = [...new Set(minutes)].sort((a, b) => a - b);
    if (updated.length === 0) {
      Alert.alert('Keep at least one alert', 'Add a minute before removing the last alert.');
      return;
    }

    const updatedPreferences = { ...preferences, minutes: updated };
    setPreferences(updatedPreferences);
    if (updatedPreferences.enabled) {
      try {
        await scheduleHourlyAlerts(updated);
      } catch (error) {
        Alert.alert('Could not update alerts', String(error));
      }
    }
  }

  async function toggleAlarm(enabled: boolean): Promise<void> {
    if (enabled) {
      try {
        const permitted = await requestNotificationPermission();
        if (!permitted) {
          Alert.alert(
            'Notifications are off',
            'Allow notifications for Traders Time in your phone settings, then switch the alarm on again.',
          );
          return;
        }
        await scheduleHourlyAlerts(preferences.minutes);
        setPreferences({ ...preferences, enabled: true });
      } catch (error) {
        Alert.alert('Could not turn on the alarm', String(error));
      }
      return;
    }

    try {
      await Notifications.cancelAllScheduledNotificationsAsync();
      setPreferences({ ...preferences, enabled: false });
    } catch (error) {
      Alert.alert('Could not turn off the alarm', String(error));
    }
  }

  async function sendTestAlert(): Promise<void> {
    try {
      const permitted = await requestNotificationPermission();
      if (!permitted) {
        Alert.alert(
          'Notifications are off',
          'Allow notifications for Traders Time in your phone settings, then try again.',
        );
        return;
      }

      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Traders Time',
          body: 'Test alert — your candle reminders are working.',
          sound: 'default',
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
          seconds: 1,
          repeats: false,
        },
      });
    } catch (error) {
      Alert.alert('Could not send test alert', String(error));
    }
  }

  function addMinute(): void {
    const minute = Number(minuteInput);
    if (!/^\d{1,2}$/.test(minuteInput) || minute < 0 || minute > 59) {
      Alert.alert('Invalid minute', 'Enter a whole number from 0 to 59.');
      return;
    }
    if (preferences.minutes.includes(minute)) {
      Alert.alert('Minute already added', `${formatMinute(minute)} is already in your alert list.`);
      return;
    }

    void updateMinutes([...preferences.minutes, minute]);
    setMinuteInput('');
    setMinuteModalVisible(false);
  }

  async function chooseSound(): Promise<void> {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'audio/*',
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets[0]) return;

      const asset = result.assets[0];
      setPreferences({
        ...preferences,
        soundUri: asset.uri,
        soundName: asset.name,
      });
      const { sound } = await Audio.Sound.createAsync({ uri: asset.uri }, { shouldPlay: true });
      if (previewRef.current) await previewRef.current.unloadAsync();
      previewRef.current = sound;
    } catch (error) {
      Alert.alert('Could not load this audio file', String(error));
    }
  }

  async function clearSound(): Promise<void> {
    try {
      if (previewRef.current) {
        await previewRef.current.unloadAsync();
        previewRef.current = null;
      }
      setPreferences({ ...preferences, soundUri: null, soundName: null });
    } catch (error) {
      Alert.alert('Could not stop the preview', String(error));
    }
  }

  useEffect(
    () => () => {
      if (previewRef.current) void previewRef.current.unloadAsync();
    },
    [],
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View>
            <Text style={styles.eyebrow}>TRADING SESSION TOOL</Text>
            <Text style={styles.title}>Traders Time</Text>
          </View>
          <View style={[styles.livePill, preferences.enabled && styles.livePillOn]}>
            <View style={[styles.liveDot, preferences.enabled && styles.liveDotOn]} />
            <Text style={[styles.liveText, preferences.enabled && styles.liveTextOn]}>
              {preferences.enabled ? 'ON' : 'OFF'}
            </Text>
          </View>
        </View>

        <View style={styles.clockCard}>
          <Text style={styles.sectionLabel}>NEXT CANDLE CHECKPOINT</Text>
          <Text style={styles.clockTime}>{nextAlert ? formatTime(nextAlert) : '--:--'}</Text>
          <Text style={styles.clockDate}>
            {nextAlert
              ? nextAlert.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
              : 'Add an alert minute to get started'}
          </Text>
          <View style={styles.divider} />
          <View style={styles.clockFooter}>
            <View>
              <Text style={styles.smallLabel}>YOUR LOCAL TIME</Text>
              <Text style={styles.currentTime}>
                {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}
              </Text>
            </View>
            <Text style={styles.timezone}>
              {Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local timezone'}
            </Text>
          </View>
        </View>

        <View style={styles.alarmCard}>
          <View style={styles.alarmCopy}>
            <Text style={styles.cardTitle}>Hourly alerts</Text>
            <Text style={styles.cardSubtitle}>Repeat every hour, all day</Text>
          </View>
          <View style={styles.alarmControls}>
            <Pressable
              style={styles.testButton}
              onPress={() => void sendTestAlert()}
              accessibilityRole="button"
              accessibilityLabel="Send test notification"
            >
              <Text style={styles.testButtonText}>Test</Text>
            </Pressable>
            <Switch
              value={preferences.enabled}
              onValueChange={(value) => void toggleAlarm(value)}
              trackColor={{ false: '#34413E', true: '#287A5A' }}
              thumbColor={preferences.enabled ? '#D8FF69' : '#A8B3AF'}
              accessibilityLabel="Turn hourly alerts on or off"
            />
          </View>
        </View>

        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.cardTitle}>Alert minutes</Text>
            <Text style={styles.cardSubtitle}>Choose when each hour to be notified</Text>
          </View>
          <Pressable
            style={styles.addButton}
            onPress={() => setMinuteModalVisible(true)}
            accessibilityRole="button"
            accessibilityLabel="Add alert minute"
          >
            <Text style={styles.addButtonText}>＋</Text>
          </Pressable>
        </View>

        <View style={styles.minutesCard}>
          <View style={styles.minuteGrid}>
            {preferences.minutes.map((minute) => (
              <View key={minute} style={styles.minuteChip}>
                <Text style={styles.minuteText}>:{formatMinute(minute)}</Text>
                <Pressable
                  onPress={() => void updateMinutes(preferences.minutes.filter((value) => value !== minute))}
                  style={styles.removeMinute}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove minute ${minute}`}
                  hitSlop={8}
                >
                  <Text style={styles.removeText}>×</Text>
                </Pressable>
              </View>
            ))}
          </View>
          <Text style={styles.hint}>
            Defaults are :14, :29, :44 and :59 — one minute before each 15-minute candle closes.
          </Text>
        </View>

        <View style={styles.sectionHeaderSound}>
          <View>
            <Text style={styles.cardTitle}>Alert sound</Text>
            <Text style={styles.cardSubtitle}>Choose an audio file to preview in the app</Text>
          </View>
        </View>
        <View style={styles.soundCard}>
          <View style={styles.soundInfo}>
            <View style={styles.soundIcon}>
              <Text style={styles.soundIconText}>♫</Text>
            </View>
            <View style={styles.soundTextWrap}>
              <Text style={styles.soundName} numberOfLines={1}>
                {preferences.soundName || 'Default notification sound'}
              </Text>
              <Text style={styles.soundNote}>
                {preferences.soundName ? 'Custom preview selected' : 'Used for background alerts'}
              </Text>
            </View>
          </View>
          <View style={styles.soundActions}>
            <Pressable style={styles.soundButton} onPress={() => void chooseSound()}>
              <Text style={styles.soundButtonText}>{preferences.soundName ? 'Change' : 'Choose audio'}</Text>
            </Pressable>
            {preferences.soundName ? (
              <Pressable style={styles.clearButton} onPress={() => void clearSound()}>
                <Text style={styles.clearButtonText}>Reset</Text>
              </Pressable>
            ) : null}
          </View>
          <Text style={styles.soundDisclaimer}>
            Background notification sounds are controlled by iOS and Android. Imported audio can be previewed
            here; use your phone’s notification sound for alerts when the app is closed.
          </Text>
        </View>

        <Text style={styles.footer}>Keep your focus on the chart. We’ll keep the time.</Text>
      </ScrollView>

      <Modal
        visible={minuteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setMinuteModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Add alert minute</Text>
            <Text style={styles.modalText}>This minute will repeat every hour (00–59).</Text>
            <TextInput
              value={minuteInput}
              onChangeText={setMinuteInput}
              placeholder="e.g. 14"
              placeholderTextColor="#71807B"
              keyboardType="number-pad"
              maxLength={2}
              style={styles.minuteInput}
              autoFocus
              accessibilityLabel="Minute from 0 to 59"
            />
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => {
                  setMinuteModalVisible(false);
                  setMinuteInput('');
                }}
                style={styles.cancelButton}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={addMinute} style={styles.confirmButton}>
                <Text style={styles.confirmText}>Add minute</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0B1110',
  },
  screen: {
    paddingHorizontal: 22,
    paddingTop: Platform.OS === 'android' ? 22 : 12,
    paddingBottom: 36,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  eyebrow: {
    color: '#91A39C',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.8,
    marginBottom: 6,
  },
  title: {
    color: '#F3F7F5',
    fontSize: 27,
    fontWeight: '700',
    letterSpacing: -0.8,
  },
  livePill: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#34413E',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    gap: 7,
  },
  livePillOn: {
    borderColor: '#28684D',
    backgroundColor: '#10251C',
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#72817C',
  },
  liveDotOn: {
    backgroundColor: '#D8FF69',
  },
  liveText: {
    color: '#9BAAA5',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
  liveTextOn: {
    color: '#D8FF69',
  },
  clockCard: {
    backgroundColor: '#121B18',
    borderColor: '#24332E',
    borderWidth: 1,
    borderRadius: 22,
    padding: 21,
    marginBottom: 16,
  },
  sectionLabel: {
    color: '#A5B5AE',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  clockTime: {
    color: '#D8FF69',
    fontSize: 56,
    fontWeight: '600',
    letterSpacing: -2,
    marginTop: 12,
  },
  clockDate: {
    color: '#A3B0AA',
    fontSize: 13,
    marginTop: 1,
  },
  divider: {
    height: 1,
    backgroundColor: '#293631',
    marginVertical: 19,
  },
  clockFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  smallLabel: {
    color: '#82928B',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.1,
    marginBottom: 4,
  },
  currentTime: {
    color: '#E8EFEB',
    fontSize: 15,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  timezone: {
    color: '#80918A',
    fontSize: 10,
    maxWidth: '55%',
    textAlign: 'right',
  },
  alarmCard: {
    backgroundColor: '#121B18',
    borderColor: '#24332E',
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 17,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 26,
  },
  alarmCopy: {
    gap: 4,
  },
  alarmControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  testButton: {
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#3D5148',
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  testButtonText: {
    color: '#C7D2CD',
    fontSize: 11,
    fontWeight: '700',
  },
  cardTitle: {
    color: '#F1F5F2',
    fontSize: 15,
    fontWeight: '700',
  },
  cardSubtitle: {
    color: '#8E9D97',
    fontSize: 11,
    marginTop: 4,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  addButton: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: '#D8FF69',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButtonText: {
    color: '#172016',
    fontSize: 23,
    fontWeight: '500',
    lineHeight: 25,
  },
  minutesCard: {
    backgroundColor: '#121B18',
    borderColor: '#24332E',
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    marginBottom: 27,
  },
  minuteGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
  },
  minuteChip: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#3D5148',
    backgroundColor: '#18241F',
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 6,
    gap: 8,
  },
  minuteText: {
    color: '#D8FF69',
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  removeMinute: {
    width: 23,
    height: 23,
    borderRadius: 8,
    backgroundColor: '#26352F',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeText: {
    color: '#A8B8B0',
    fontSize: 17,
    lineHeight: 20,
  },
  hint: {
    color: '#8E9D97',
    fontSize: 11,
    lineHeight: 17,
    marginTop: 14,
  },
  sectionHeaderSound: {
    marginBottom: 12,
  },
  soundCard: {
    backgroundColor: '#121B18',
    borderColor: '#24332E',
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    marginBottom: 25,
  },
  soundInfo: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  soundIcon: {
    width: 39,
    height: 39,
    borderRadius: 13,
    backgroundColor: '#203027',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
  },
  soundIconText: {
    color: '#D8FF69',
    fontSize: 22,
    fontWeight: '700',
  },
  soundTextWrap: {
    flex: 1,
  },
  soundName: {
    color: '#EAF0EC',
    fontSize: 12,
    fontWeight: '600',
  },
  soundNote: {
    color: '#8E9D97',
    fontSize: 10,
    marginTop: 4,
  },
  soundActions: {
    flexDirection: 'row',
    gap: 9,
    marginTop: 14,
  },
  soundButton: {
    backgroundColor: '#203027',
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  soundButtonText: {
    color: '#D8FF69',
    fontSize: 11,
    fontWeight: '700',
  },
  clearButton: {
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  clearButtonText: {
    color: '#A9B6B0',
    fontSize: 11,
    fontWeight: '600',
  },
  soundDisclaimer: {
    color: '#82928B',
    fontSize: 10,
    lineHeight: 15,
    marginTop: 12,
  },
  footer: {
    color: '#60716A',
    textAlign: 'center',
    fontSize: 10,
    letterSpacing: 0.3,
    marginTop: 4,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#15201B',
    borderColor: '#33443B',
    borderWidth: 1,
    borderRadius: 20,
    padding: 21,
  },
  modalTitle: {
    color: '#F2F6F3',
    fontSize: 19,
    fontWeight: '700',
  },
  modalText: {
    color: '#9BAAA3',
    fontSize: 12,
    marginTop: 7,
  },
  minuteInput: {
    color: '#F2F6F3',
    backgroundColor: '#0D1511',
    borderWidth: 1,
    borderColor: '#3D5148',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 18,
    marginTop: 17,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
    marginTop: 18,
  },
  cancelButton: {
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  cancelText: {
    color: '#A9B6B0',
    fontSize: 12,
    fontWeight: '600',
  },
  confirmButton: {
    backgroundColor: '#D8FF69',
    borderRadius: 11,
    paddingHorizontal: 15,
    paddingVertical: 11,
  },
  confirmText: {
    color: '#172016',
    fontSize: 12,
    fontWeight: '700',
  },
});
