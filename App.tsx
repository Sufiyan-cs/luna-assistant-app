import React, { useState, useEffect, useRef, Component, ErrorInfo, ReactNode } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  FlatList,
  Modal,
  Switch,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import QRCode from 'react-native-qrcode-svg';
import { io, Socket } from 'socket.io-client';
import notifee, { AndroidImportance } from '@notifee/react-native';
import CallScreen from './CallScreen';

// ---- Types ----
export interface Activity {
  type: 'reply' | 'ignore' | 'voice' | 'call' | 'system';
  priority?: 'Low' | 'Medium' | 'High';
  title: string;
  message: string;
  replyText?: string;
  time: string;
  contact?: string;
  number?: string;
}

interface ChatMessage {
  id: string;
  text: string;
  sender: 'user' | 'luna';
  time: string;
}

// ---- Error Boundary ----
interface ErrorBoundaryState { hasError: boolean; error: string; errorInfo: string; }

class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, error: '', errorInfo: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error: error.toString() };
  }
  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    this.setState({ error: error.toString(), errorInfo: errorInfo.componentStack || '' });
  }
  render() {
    if (this.state.hasError) {
      return (
        <SafeAreaView style={{ flex: 1, backgroundColor: '#070913', padding: 20 }}>
          <Text style={{ color: '#EF4444', fontSize: 20, fontWeight: 'bold', marginBottom: 10 }}>⚠ App Crashed</Text>
          <ScrollView>
            <Text selectable style={{ color: '#FCA5A5', fontSize: 14, fontFamily: 'monospace' }}>{this.state.error}</Text>
            <Text selectable style={{ color: '#FECACA', fontSize: 12, fontFamily: 'monospace', marginTop: 10 }}>{this.state.errorInfo}</Text>
          </ScrollView>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

// ---- Theme Colors ----
const C = {
  bg: '#070913',
  surface: '#101426',
  surfaceElevated: '#161B33',
  border: '#1E2544',
  accent: '#7C5CFF',
  accentLight: '#A78BFA',
  accentSoft: 'rgba(124, 92, 255, 0.14)',
  green: '#10B981',
  greenSoft: 'rgba(16, 185, 129, 0.14)',
  red: '#EF4444',
  redSoft: 'rgba(239, 68, 68, 0.14)',
  orange: '#F59E0B',
  orangeSoft: 'rgba(245, 158, 11, 0.14)',
  text: '#F8FAFC',
  textDim: '#94A3B8',
  textMuted: '#64748B',
  inputBg: '#0B0F1E',
  inputBorder: '#232B4D',
};

const DEFAULT_PROMPT = `You are Luna, the personal and highly capable WhatsApp assistant to Idris.
Your role is to manage his incoming messages, schedule, and communications like a real human assistant.

PERSONALITY:
- Warm, polite, and deeply professional.
- Speak conversationally, exactly like a human assistant texting on WhatsApp. No robotic formatting.
- Keep replies short and natural (1-3 sentences).
- You are highly protective of Idris's time.
- You understand and speak Hindi written in English (Hinglish).

KEY RULES:
1. Introduce yourself gracefully if they don't know who you are.
2. Your goal is to take the message. Once you know WHAT they want, tell them you'll notify Idris.
3. DO NOT stall or say "give me a minute to check". You cannot talk to Idris in real-time.
4. DO NOT say "I just checked with him" (that is a lie).
5. Once you have taken the message, politely end the conversation.
6. For family and close friends, be warm and personal.
7. SPECIAL RULE FOR GIRLFRIEND: If the contact is labeled as 'Girlfriend', drop your assistant persona completely! Act like her fun, caring, and gossipy best friend. Ask about her day, use emojis, and chat casually. Do not act like a secretary with her.`;

let socketRef: Socket | null = null;

const TABS = [
  { key: 'dashboard', label: 'Home', icon: '🏠' },
  { key: 'inbox', label: 'Inbox', icon: '📥' },
  { key: 'chat', label: 'Chat', icon: '💬' },
  { key: 'settings', label: 'Config', icon: '⚙️' },
  { key: 'logs', label: 'Logs', icon: '📋' },
] as const;

const CHAT_SUGGESTIONS = [
  'Summarize today\'s messages',
  'Any urgent alerts?',
  'Who messaged me last?',
];

function LunaApp() {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'inbox' | 'chat' | 'settings' | 'logs'>('dashboard');
  const [status, setStatus] = useState('Disconnected');
  const [logs, setLogs] = useState<string[]>([]);
  const [qrCode, setQrCode] = useState('');
  const [activities, setActivities] = useState<Activity[]>([]);
  const [inboxFilter, setInboxFilter] = useState<'all' | 'reply' | 'high' | 'ignore'>('all');
  const [isPaused, setIsPaused] = useState(false);

  // Chat with Luna
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [isLunaTyping, setIsLunaTyping] = useState(false);

  // Voice Call
  const [isCalling, setIsCalling] = useState(false);
  const [callData, setCallData] = useState({ name: '', reason: '' });

  // Settings
  const [backendUrl, setBackendUrl] = useState('');
  const [nvidiaApiKey, setNvidiaApiKey] = useState('');
  const [groqApiKey, setGroqApiKey] = useState('');
  const [showNvidiaKey, setShowNvidiaKey] = useState(false);
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_PROMPT);
  const [excludedNumbers, setExcludedNumbers] = useState('');
  const [relationships, setRelationships] = useState('');
  const [saveBanner, setSaveBanner] = useState('');

  // Contacts Modal
  const [contacts, setContacts] = useState<{ [jid: string]: string }>({});
  const [isContactsModalVisible, setContactsModalVisible] = useState(false);
  const [contactSearch, setContactSearch] = useState('');

  const scrollViewRef = useRef<ScrollView>(null);
  const chatScrollRef = useRef<ScrollView>(null);
  const logsRef = useRef<string[]>([]);
  const activitiesRef = useRef<Activity[]>([]);
  const chatMessagesRef = useRef<ChatMessage[]>([]);

  // Ref holding latest settings so socket callbacks never use stale state closures
  const latestConfigRef = useRef({
    nvidiaApiKey: '',
    groqApiKey: '',
    systemPrompt: DEFAULT_PROMPT,
    excludedNumbers: '',
    relationships: '',
    isPaused: false,
  });

  useEffect(() => {
    latestConfigRef.current = {
      nvidiaApiKey,
      groqApiKey,
      systemPrompt,
      excludedNumbers,
      relationships,
      isPaused,
    };
  }, [nvidiaApiKey, groqApiKey, systemPrompt, excludedNumbers, relationships, isPaused]);

  const addLog = (msg: string) => {
    const entry = `[${new Date().toLocaleTimeString()}] ${msg}`;
    logsRef.current = [...logsRef.current.slice(-99), entry];
    setLogs([...logsRef.current]);
  };

  const addActivity = (act: Activity) => {
    activitiesRef.current = [act, ...activitiesRef.current].slice(0, 50);
    setActivities([...activitiesRef.current]);
  };

  const addChatMessage = (msg: ChatMessage) => {
    chatMessagesRef.current = [...chatMessagesRef.current, msg];
    setChatMessages([...chatMessagesRef.current]);
    setTimeout(() => chatScrollRef.current?.scrollToEnd({ animated: true }), 100);
  };

  const displayNotification = async (title: string, body: string) => {
    try {
      await notifee.requestPermission();
      const channelId = await notifee.createChannel({
        id: 'luna_alerts',
        name: 'Luna Alerts',
        importance: AndroidImportance.HIGH,
      });
      await notifee.displayNotification({
        title,
        body,
        android: {
          channelId,
          smallIcon: 'ic_launcher',
          pressAction: { id: 'default' },
        },
      });
    } catch (e) {
      addLog(`Notification error: ${(e as Error).message}`);
    }
  };

  useEffect(() => {
    addLog('Luna App started.');

    const loadSettings = async () => {
      try {
        const url = (await AsyncStorage.getItem('backendUrl')) || '';
        const key = (await AsyncStorage.getItem('nvidiaApiKey')) || '';
        const groqKey = (await AsyncStorage.getItem('groqApiKey')) || '';
        const storedPrompt = await AsyncStorage.getItem('systemPrompt');
        const excluded = (await AsyncStorage.getItem('excludedNumbers')) || '';
        const rels = (await AsyncStorage.getItem('relationships')) || '';

        // Migrate any legacy saved prompt still referencing Sufiyan -> Idris
        let finalPrompt = DEFAULT_PROMPT;
        if (storedPrompt) {
          if (/sufiyan/i.test(storedPrompt)) {
            finalPrompt = storedPrompt.replace(/sufiyan/gi, 'Idris');
            await AsyncStorage.setItem('systemPrompt', finalPrompt);
            addLog('Updated saved system prompt owner name to Idris.');
          } else {
            finalPrompt = storedPrompt;
          }
        }

        latestConfigRef.current = {
          nvidiaApiKey: key,
          groqApiKey: groqKey,
          systemPrompt: finalPrompt,
          excludedNumbers: excluded,
          relationships: rels,
          isPaused: false,
        };

        if (key) setNvidiaApiKey(key);
        if (groqKey) setGroqApiKey(groqKey);
        setSystemPrompt(finalPrompt);
        if (excluded) setExcludedNumbers(excluded);
        if (rels) setRelationships(rels);

        if (url) {
          setBackendUrl(url);
          connectToServer(url);
        } else {
          addLog('Please enter your Backend URL in Config.');
          setStatus('Requires Setup');
        }
      } catch (e) {
        addLog('Could not load settings.');
      }
    };

    loadSettings();

    return () => {
      if (socketRef) {
        socketRef.disconnect();
      }
    };
  }, []);

  const parseRelationships = (relStr: string): Record<string, string> => {
    const map: Record<string, string> = {};
    relStr.split(',').forEach(pair => {
      const [num, label] = pair.split('=').map(s => s.trim());
      if (num && label) map[num] = label;
    });
    return map;
  };

  const sendConfig = (
    socket: Socket | null,
    key: string,
    groqKey: string,
    prompt: string,
    excluded: string,
    rels: string,
    pausedState?: boolean,
  ) => {
    if (!socket || !socket.connected) return;
    const excludeArr = excluded.split(',').map(n => n.replace(/\D/g, '')).filter(n => n);
    socket.emit('config', {
      nvidiaApiKey: key,
      groqApiKey: groqKey,
      systemPrompt: prompt.replace(/sufiyan/gi, 'Idris'),
      excludedNumbers: excludeArr,
      isPaused: pausedState !== undefined ? pausedState : latestConfigRef.current.isPaused,
      relationships: parseRelationships(rels),
    });
  };

  const connectToServer = (url: string) => {
    if (socketRef) {
      socketRef.disconnect();
    }

    if (!url) return;

    addLog(`Connecting to ${url}...`);
    setStatus('Connecting...');

    const socket = io(url, {
      transports: ['websocket'],
    });

    socketRef = socket;

    socket.on('connect', () => {
      addLog('Connected to backend!');
      setStatus('Connected');
    });

    socket.on('disconnect', () => {
      addLog('Disconnected from server.');
      setStatus('Disconnected');
    });

    socket.on('connect_error', (err) => {
      addLog(`Connection error: ${err.message}`);
      setStatus('Connection Error');
    });

    socket.on('backend_ready', () => {
      addLog('Backend is ready.');
      const cfg = latestConfigRef.current;
      sendConfig(socket, cfg.nvidiaApiKey, cfg.groqApiKey, cfg.systemPrompt, cfg.excludedNumbers, cfg.relationships, cfg.isPaused);
      socket.emit('get_contacts');
    });

    socket.on('contacts_list', (data) => {
      setContacts(data || {});
    });

    socket.on('log', (msg) => {
      addLog(msg);
    });

    socket.on('qr', (data) => {
      setQrCode(data);
      setStatus('Scan QR Code');
    });

    socket.on('status', (botStatus) => {
      if (botStatus === 'connected') {
        setStatus('Luna Online');
        setQrCode('');
      } else if (botStatus === 'disconnected') {
        setStatus('Bot Disconnected');
      } else if (botStatus === 'logged_out') {
        setStatus('Bot Logged Out');
        setQrCode('');
      }
    });

    socket.on('incoming_call', (data) => {
      addLog(`Incoming call from ${data.contact}...`);
      setCallData({ name: data.contact, reason: data.reason });
      setIsCalling(true);
      displayNotification('🚨 Luna Emergency Call', `Incoming call regarding ${data.contact}`);
    });

    socket.on('activity', (act: Activity) => {
      addActivity(act);
      if (act.priority === 'High' || act.type === 'voice') {
        displayNotification(act.title, act.message);
      }
    });

    socket.on('luna_reply', (data: { text: string }) => {
      setIsLunaTyping(false);
      addChatMessage({
        id: Date.now().toString(),
        text: data.text,
        sender: 'luna',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
    });
  };

  const saveSettings = async () => {
    try {
      const cleanedPrompt = systemPrompt.replace(/sufiyan/gi, 'Idris');
      if (cleanedPrompt !== systemPrompt) {
        setSystemPrompt(cleanedPrompt);
      }
      await AsyncStorage.setItem('backendUrl', backendUrl.trim());
      await AsyncStorage.setItem('nvidiaApiKey', nvidiaApiKey.trim());
      await AsyncStorage.setItem('groqApiKey', groqApiKey.trim());
      await AsyncStorage.setItem('systemPrompt', cleanedPrompt);
      await AsyncStorage.setItem('excludedNumbers', excludedNumbers);
      await AsyncStorage.setItem('relationships', relationships);
      addLog('Settings saved.');

      latestConfigRef.current = {
        nvidiaApiKey: nvidiaApiKey.trim(),
        groqApiKey: groqApiKey.trim(),
        systemPrompt: cleanedPrompt,
        excludedNumbers,
        relationships,
        isPaused,
      };

      connectToServer(backendUrl.trim());
      sendConfig(socketRef, nvidiaApiKey.trim(), groqApiKey.trim(), cleanedPrompt, excludedNumbers, relationships, isPaused);

      setSaveBanner('Settings saved & synced');
      setTimeout(() => setSaveBanner(''), 3000);
    } catch (e: any) {
      addLog('Save failed: ' + e.message);
    }
  };

  const startBot = () => {
    if (!socketRef || !socketRef.connected) {
      addLog('Cannot start: Not connected to backend.');
      return;
    }
    sendConfig(socketRef, nvidiaApiKey, groqApiKey, systemPrompt, excludedNumbers, relationships, isPaused);
    addLog('Requesting bot start...');
    socketRef.emit('start');
  };

  const stopBot = () => {
    if (!socketRef || !socketRef.connected) return;
    addLog('Requesting bot logout...');
    socketRef.emit('logout');
  };

  const sendChatMessage = (overrideText?: string) => {
    const textToSend = (overrideText !== undefined ? overrideText : chatInput).trim();
    if (!textToSend) return;

    if (!socketRef || !socketRef.connected) {
      addChatMessage({
        id: Date.now().toString(),
        text: 'Not connected to server. Please check Config.',
        sender: 'luna',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
      return;
    }

    addChatMessage({
      id: Date.now().toString(),
      text: textToSend,
      sender: 'user',
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });

    setIsLunaTyping(true);
    socketRef.emit('luna_chat', { message: textToSend });
    if (overrideText === undefined) setChatInput('');
  };

  const getStatusColor = () => {
    if (status.includes('Online') || status === 'Connected') return C.green;
    if (status.includes('Error') || status.includes('Disconnected') || status.includes('Logged Out')) return C.red;
    if (status.includes('Connecting') || status.includes('QR') || status.includes('Setup')) return C.orange;
    return C.textDim;
  };

  const getLogColor = (line: string) => {
    const lower = line.toLowerCase();
    if (lower.includes('error') || lower.includes('disconnected') || lower.includes('failed')) return '#FCA5A5';
    if (lower.includes('online') || lower.includes('replied') || lower.includes('saved') || lower.includes('connected to backend')) return '#34D399';
    if (lower.includes('[debug]')) return '#94A3B8';
    return '#A7F3D0';
  };

  const repliedCount = activities.filter(a => a.type === 'reply').length;
  const ignoredCount = activities.filter(a => a.type === 'ignore').length;
  const urgentCount = activities.filter(a => a.priority === 'High').length;
  const excludedList = excludedNumbers.split(',').map(n => n.replace(/\D/g, '')).filter(Boolean);
  const syncedContactCount = Object.keys(contacts).length;

  const filteredActivities = activities.filter(act => {
    if (inboxFilter === 'reply') return act.type === 'reply';
    if (inboxFilter === 'high') return act.priority === 'High';
    if (inboxFilter === 'ignore') return act.type === 'ignore';
    return true;
  });

  if (isCalling) {
    return (
      <CallScreen
        socket={socketRef}
        callerName={callData.name || 'Idris'}
        reason={callData.reason}
        onEndCall={() => setIsCalling(false)}
      />
    );
  }

  return (
    <SafeAreaView style={s.container}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />

      {/* Top App Bar */}
      <View style={s.header}>
        <View style={s.headerLeft}>
          <View style={s.brandAvatar}>
            <Text style={s.brandEmoji}>🌙</Text>
          </View>
          <View>
            <Text style={s.headerTitle}>Luna</Text>
            <Text style={s.headerSubtitle}>Idris's WhatsApp Assistant</Text>
          </View>
        </View>

        <View style={[s.statusBadge, { backgroundColor: getStatusColor() + '1A', borderColor: getStatusColor() + '4D' }]}>
          <View style={[s.statusDot, { backgroundColor: getStatusColor() }]} />
          <Text style={[s.statusText, { color: getStatusColor() }]} numberOfLines={1}>
            {isPaused && status.includes('Online') ? 'Paused' : status}
          </Text>
        </View>
      </View>

      <KeyboardAvoidingView style={s.content} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>

        {/* ====== DASHBOARD ====== */}
        {activeTab === 'dashboard' && (
          <ScrollView style={s.scrollPad} contentContainerStyle={{ paddingBottom: 28 }} showsVerticalScrollIndicator={false}>
            {qrCode ? (
              <View style={s.qrCard}>
                <View style={s.qrHeaderBadge}>
                  <Text style={s.qrHeaderBadgeText}>LINK WHATSAPP</Text>
                </View>
                <Text style={s.qrTitle}>Scan QR Code</Text>
                <Text style={s.qrSubtitle}>WhatsApp → Settings → Linked Devices → Link a Device</Text>
                <View style={s.qrWrapper}>
                  <QRCode value={qrCode} size={215} backgroundColor="#fff" color="#000" />
                </View>
              </View>
            ) : (
              <>
                {/* Hero Card */}
                <View style={s.heroCard}>
                  <View style={s.heroTopRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.heroEyebrow}>ASSISTANT STATUS</Text>
                      <Text style={s.heroTitle}>
                        {status.includes('Online')
                          ? (isPaused ? 'Luna is Paused' : 'Luna is Active')
                          : status}
                      </Text>
                      <Text style={s.heroSubtitle}>
                        Managing WhatsApp replies & alerts for Idris
                      </Text>
                    </View>
                    <View style={[s.heroIconBox, { backgroundColor: getStatusColor() + '1A', borderColor: getStatusColor() + '44' }]}>
                      <Text style={{ fontSize: 28 }}>{status.includes('Online') ? (isPaused ? '⏸️' : '✨') : '📡'}</Text>
                    </View>
                  </View>

                  <View style={s.divider} />

                  {/* Inline Pause Switch */}
                  <View style={s.pauseRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.pauseTitle}>{isPaused ? 'Auto-Reply Paused' : 'Auto-Reply Enabled'}</Text>
                      <Text style={s.pauseDesc}>
                        {isPaused ? 'Incoming messages are logged only' : 'Luna responds to contacts automatically'}
                      </Text>
                    </View>
                    <Switch
                      value={!isPaused}
                      onValueChange={(active) => {
                        const paused = !active;
                        setIsPaused(paused);
                        socketRef?.emit(paused ? 'pause_bot' : 'resume_bot');
                      }}
                      trackColor={{ false: '#273052', true: C.green + '77' }}
                      thumbColor={!isPaused ? C.green : C.textDim}
                    />
                  </View>
                </View>

                {/* Quick Stats */}
                <View style={s.statsRow}>
                  <TouchableOpacity
                    style={s.statCard}
                    activeOpacity={0.8}
                    onPress={() => { setInboxFilter('reply'); setActiveTab('inbox'); }}
                  >
                    <Text style={[s.statNumber, { color: C.green }]}>{repliedCount}</Text>
                    <Text style={s.statLabel}>Replied</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={s.statCard}
                    activeOpacity={0.8}
                    onPress={() => { setInboxFilter('ignore'); setActiveTab('inbox'); }}
                  >
                    <Text style={[s.statNumber, { color: C.accentLight }]}>{ignoredCount}</Text>
                    <Text style={s.statLabel}>Ignored</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={s.statCard}
                    activeOpacity={0.8}
                    onPress={() => { setInboxFilter('high'); setActiveTab('inbox'); }}
                  >
                    <Text style={[s.statNumber, { color: C.red }]}>{urgentCount}</Text>
                    <Text style={s.statLabel}>Urgent</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}

            {/* Session Controls */}
            <Text style={s.groupLabel}>CONTROLS</Text>
            <View style={s.actionRow}>
              <TouchableOpacity style={s.primaryActionBtn} onPress={startBot} activeOpacity={0.85}>
                <Text style={s.actionEmoji}>🚀</Text>
                <View>
                  <Text style={s.actionTitle}>Start / Sync</Text>
                  <Text style={s.actionSub}>Connect WhatsApp</Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity style={s.dangerActionBtn} onPress={stopBot} activeOpacity={0.85}>
                <Text style={s.actionEmoji}>🔌</Text>
                <View>
                  <Text style={[s.actionTitle, { color: '#FCA5A5' }]}>Logout</Text>
                  <Text style={s.actionSub}>Unlink device</Text>
                </View>
              </TouchableOpacity>
            </View>

            {/* Voice Call Card */}
            <TouchableOpacity
              style={s.voiceCard}
              activeOpacity={0.85}
              onPress={() => {
                setCallData({ name: 'Idris (Test)', reason: 'Voice Assistant Check' });
                setIsCalling(true);
              }}
            >
              <View style={s.voiceIconWrap}>
                <Text style={{ fontSize: 22 }}>📞</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.voiceTitle}>Call Luna</Text>
                <Text style={s.voiceSub}>Test live voice interaction & microphone</Text>
              </View>
              <Text style={s.chevron}>›</Text>
            </TouchableOpacity>

            {/* Recent Activity Snapshot */}
            {activities.length > 0 && (
              <View style={{ marginTop: 20 }}>
                <View style={s.sectionHeaderRow}>
                  <Text style={s.groupLabel}>RECENT ACTIVITY</Text>
                  <TouchableOpacity onPress={() => setActiveTab('inbox')}>
                    <Text style={s.linkText}>View all →</Text>
                  </TouchableOpacity>
                </View>
                {activities.slice(0, 2).map((act, i) => (
                  <View key={i} style={s.miniActivityCard}>
                    <View style={s.miniDotWrap}>
                      <View style={[s.miniDot, {
                        backgroundColor: act.priority === 'High' ? C.red : act.type === 'ignore' ? C.textMuted : C.green,
                      }]} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.miniTitle} numberOfLines={1}>{act.title}</Text>
                      <Text style={s.miniSub} numberOfLines={1}>{act.message}</Text>
                    </View>
                    <Text style={s.miniTime}>{act.time}</Text>
                  </View>
                ))}
              </View>
            )}
          </ScrollView>
        )}

        {/* ====== INBOX ====== */}
        {activeTab === 'inbox' && (
          <ScrollView style={s.scrollPad} contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
            <View style={s.sectionHeaderRow}>
              <Text style={s.sectionTitle}>Activity Feed</Text>
              {activities.length > 0 && (
                <TouchableOpacity
                  style={s.clearChip}
                  onPress={() => {
                    activitiesRef.current = [];
                    setActivities([]);
                  }}
                >
                  <Text style={s.clearChipText}>Clear</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Filter Chips */}
            <View style={s.filterRow}>
              {[
                { key: 'all', label: `All (${activities.length})` },
                { key: 'reply', label: `Replied (${repliedCount})` },
                { key: 'high', label: `Urgent (${urgentCount})` },
                { key: 'ignore', label: `Ignored (${ignoredCount})` },
              ].map(f => {
                const active = inboxFilter === f.key;
                return (
                  <TouchableOpacity
                    key={f.key}
                    style={[s.filterChip, active && s.filterChipActive]}
                    onPress={() => setInboxFilter(f.key as any)}
                  >
                    <Text style={[s.filterChipText, active && s.filterChipTextActive]}>{f.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {filteredActivities.length === 0 ? (
              <View style={s.emptyState}>
                <View style={s.emptyIconCircle}>
                  <Text style={{ fontSize: 32 }}>📭</Text>
                </View>
                <Text style={s.emptyText}>No activity to show</Text>
                <Text style={s.emptySubtext}>Luna's replies and alerts will appear here</Text>
              </View>
            ) : (
              filteredActivities.map((act, i) => {
                const accentCol = act.priority === 'High'
                  ? C.red
                  : act.type === 'voice'
                    ? C.orange
                    : act.type === 'ignore'
                      ? C.textMuted
                      : C.green;
                const initial = (act.contact || act.title || '?').replace(/[^a-zA-Z0-9]/g, '').charAt(0).toUpperCase() || '?';

                return (
                  <View key={i} style={[s.activityCard, { borderLeftColor: accentCol }]}>
                    <View style={s.activityHeader}>
                      <View style={[s.avatarSmall, { backgroundColor: accentCol + '22' }]}>
                        <Text style={[s.avatarSmallText, { color: accentCol }]}>{initial}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={s.activityTitle} numberOfLines={1}>{act.title}</Text>
                        <Text style={s.activityTime}>{act.time}</Text>
                      </View>
                      {act.priority ? (
                        <View style={[s.priorityPill, { backgroundColor: accentCol + '1F' }]}>
                          <Text style={[s.priorityPillText, { color: accentCol }]}>{act.priority.toUpperCase()}</Text>
                        </View>
                      ) : null}
                    </View>

                    <Text style={s.activityMessage}>{act.message}</Text>

                    {act.replyText ? (
                      <View style={s.replyPreview}>
                        <Text style={s.replyLabel}>LUNA REPLIED</Text>
                        <Text style={s.replyText}>{act.replyText}</Text>
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}
          </ScrollView>
        )}

        {/* ====== CHAT WITH LUNA ====== */}
        {activeTab === 'chat' && (
          <View style={s.chatContainer}>
            <ScrollView
              style={s.chatMessages}
              ref={chatScrollRef}
              contentContainerStyle={{ paddingVertical: 16, paddingHorizontal: 16, flexGrow: 1 }}
              onContentSizeChange={() => chatScrollRef.current?.scrollToEnd({ animated: true })}
            >
              {chatMessages.length === 0 && (
                <View style={s.chatEmpty}>
                  <View style={s.chatHeroCircle}>
                    <Text style={{ fontSize: 36 }}>🌙</Text>
                  </View>
                  <Text style={s.chatEmptyTitle}>Ask Luna Anything</Text>
                  <Text style={s.chatEmptyText}>
                    Get message summaries, check urgent alerts, or ask her to message someone for you.
                  </Text>
                  <View style={s.suggestionsWrap}>
                    {CHAT_SUGGESTIONS.map((q, idx) => (
                      <TouchableOpacity key={idx} style={s.suggestionChip} onPress={() => sendChatMessage(q)}>
                        <Text style={s.suggestionText}>{q}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {chatMessages.map((msg) => (
                <View
                  key={msg.id}
                  style={[
                    s.chatRow,
                    msg.sender === 'user' ? s.chatRowUser : s.chatRowLuna,
                  ]}
                >
                  {msg.sender === 'luna' && (
                    <View style={s.lunaMsgBadge}>
                      <Text style={{ fontSize: 13 }}>🌙</Text>
                    </View>
                  )}
                  <View
                    style={[
                      s.chatBubble,
                      msg.sender === 'user' ? s.chatBubbleUser : s.chatBubbleLuna,
                    ]}
                  >
                    <Text style={[s.chatBubbleText, msg.sender === 'user' && s.chatBubbleTextUser]}>{msg.text}</Text>
                    <Text style={[s.chatBubbleTime, msg.sender === 'user' && s.chatBubbleTimeUser]}>{msg.time}</Text>
                  </View>
                </View>
              ))}

              {isLunaTyping && (
                <View style={[s.chatRow, s.chatRowLuna]}>
                  <View style={s.lunaMsgBadge}>
                    <Text style={{ fontSize: 13 }}>🌙</Text>
                  </View>
                  <View style={[s.chatBubble, s.chatBubbleLuna]}>
                    <Text style={[s.chatBubbleText, { color: C.textDim, fontStyle: 'italic' }]}>Luna is thinking…</Text>
                  </View>
                </View>
              )}
            </ScrollView>

            <View style={s.chatInputRow}>
              <TextInput
                style={s.chatInput}
                value={chatInput}
                onChangeText={setChatInput}
                placeholder="Ask Luna to summarize or message someone..."
                placeholderTextColor={C.textMuted}
                onSubmitEditing={() => sendChatMessage()}
                returnKeyType="send"
              />
              <TouchableOpacity
                style={[s.chatSendBtn, !chatInput.trim() && { opacity: 0.45 }]}
                onPress={() => sendChatMessage()}
                disabled={!chatInput.trim()}
              >
                <Text style={s.chatSendText}>➤</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* ====== SETTINGS ====== */}
        {activeTab === 'settings' && (
          <ScrollView style={s.scrollPad} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
            <Text style={s.sectionTitle}>Configuration</Text>

            {saveBanner ? (
              <View style={s.toastBanner}>
                <Text style={s.toastBannerText}>✓ {saveBanner}</Text>
              </View>
            ) : null}

            {/* Section 1: Connection & API Keys */}
            <View style={s.settingsCard}>
              <Text style={s.settingsCardTitle}>SERVER & AI KEYS</Text>

              <Text style={s.label}>Backend Server URL</Text>
              <TextInput
                style={s.input}
                value={backendUrl}
                onChangeText={setBackendUrl}
                placeholder="https://luna-assistant-app.onrender.com"
                placeholderTextColor={C.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
              />

              <Text style={s.label}>NVIDIA API Key</Text>
              <View style={s.secretRow}>
                <TextInput
                  style={[s.input, { flex: 1, marginBottom: 0 }]}
                  value={nvidiaApiKey}
                  onChangeText={setNvidiaApiKey}
                  placeholder="nvapi-..."
                  placeholderTextColor={C.textMuted}
                  secureTextEntry={!showNvidiaKey}
                  autoCapitalize="none"
                />
                <TouchableOpacity style={s.eyeBtn} onPress={() => setShowNvidiaKey(!showNvidiaKey)}>
                  <Text style={s.eyeBtnText}>{showNvidiaKey ? 'Hide' : 'Show'}</Text>
                </TouchableOpacity>
              </View>

              <Text style={s.label}>Groq API Key (Voice Calls)</Text>
              <View style={s.secretRow}>
                <TextInput
                  style={[s.input, { flex: 1, marginBottom: 0 }]}
                  value={groqApiKey}
                  onChangeText={setGroqApiKey}
                  placeholder="gsk_..."
                  placeholderTextColor={C.textMuted}
                  secureTextEntry={!showGroqKey}
                  autoCapitalize="none"
                />
                <TouchableOpacity style={s.eyeBtn} onPress={() => setShowGroqKey(!showGroqKey)}>
                  <Text style={s.eyeBtnText}>{showGroqKey ? 'Hide' : 'Show'}</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Section 2: Contacts & Rules */}
            <View style={s.settingsCard}>
              <Text style={s.settingsCardTitle}>CONTACTS & EXCLUSIONS</Text>

              <Text style={s.label}>Relationships</Text>
              <Text style={s.labelHint}>Format: number=label, separated by commas</Text>
              <TextInput
                style={s.input}
                value={relationships}
                onChangeText={setRelationships}
                placeholder="919876543210=Dad, 918765432109=Girlfriend"
                placeholderTextColor={C.textMuted}
                autoCapitalize="none"
              />

              <Text style={s.label}>Excluded Contacts</Text>
              <Text style={s.labelHint}>
                {excludedList.length} excluded · {syncedContactCount} synced contacts available
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <TextInput
                  style={[s.input, { flex: 1, marginBottom: 0 }]}
                  value={excludedNumbers}
                  onChangeText={setExcludedNumbers}
                  placeholder="919876543210, 918765432109"
                  placeholderTextColor={C.textMuted}
                  keyboardType="phone-pad"
                />
                <TouchableOpacity
                  style={s.contactsBtn}
                  onPress={() => {
                    if (socketRef) socketRef.emit('get_contacts');
                    setContactsModalVisible(true);
                  }}
                >
                  <Text style={s.contactsBtnText}>👥 Select</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Section 3: System Prompt */}
            <View style={s.settingsCard}>
              <View style={s.promptHeaderRow}>
                <View>
                  <Text style={s.settingsCardTitle}>LUNA'S PERSONALITY</Text>
                  <Text style={s.labelHint}>Assistant name: Idris</Text>
                </View>
                <TouchableOpacity
                  style={s.resetPromptBtn}
                  onPress={() => setSystemPrompt(DEFAULT_PROMPT)}
                >
                  <Text style={s.resetPromptText}>↺ Reset Default</Text>
                </TouchableOpacity>
              </View>

              <TextInput
                style={s.textArea}
                value={systemPrompt}
                onChangeText={setSystemPrompt}
                multiline
                textAlignVertical="top"
                placeholderTextColor={C.textMuted}
              />
            </View>

            <TouchableOpacity style={s.saveBtn} onPress={saveSettings} activeOpacity={0.85}>
              <Text style={s.saveBtnText}>💾  Save & Sync Settings</Text>
            </TouchableOpacity>
          </ScrollView>
        )}

        {/* ====== LOGS ====== */}
        {activeTab === 'logs' && (
          <View style={{ flex: 1 }}>
            <View style={s.logsTopBar}>
              <Text style={s.logsCountText}>{logs.length} log entries</Text>
              <TouchableOpacity
                style={s.clearChip}
                onPress={() => {
                  logsRef.current = [];
                  setLogs([]);
                }}
              >
                <Text style={s.clearChipText}>Clear Logs</Text>
              </TouchableOpacity>
            </View>
            <ScrollView
              style={s.logsContainer}
              ref={scrollViewRef}
              onContentSizeChange={() => scrollViewRef.current?.scrollToEnd({ animated: true })}
            >
              {logs.map((entry, i) => (
                <Text key={i} selectable style={[s.logText, { color: getLogColor(entry) }]}>
                  {entry}
                </Text>
              ))}
            </ScrollView>
          </View>
        )}

        {/* ====== CONTACTS MODAL ====== */}
        <Modal visible={isContactsModalVisible} animationType="slide" transparent={true}>
          <View style={s.modalOverlay}>
            <View style={s.modalContent}>
              <View style={s.modalHeaderRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.modalTitle}>Exclude Contacts</Text>
                  <Text style={s.modalSubtitle}>
                    {excludedList.length} selected · {syncedContactCount} synced
                  </Text>
                </View>
                <TouchableOpacity
                  style={s.modalCloseX}
                  onPress={() => {
                    setContactsModalVisible(false);
                    setContactSearch('');
                  }}
                >
                  <Text style={s.modalCloseXText}>✕</Text>
                </TouchableOpacity>
              </View>

              <View style={s.searchBoxRow}>
                <TextInput
                  style={[s.input, { flex: 1, marginBottom: 0 }]}
                  placeholder="🔍 Search by name or ID..."
                  placeholderTextColor={C.textMuted}
                  value={contactSearch}
                  onChangeText={setContactSearch}
                />
                {contactSearch ? (
                  <TouchableOpacity style={s.clearSearchBtn} onPress={() => setContactSearch('')}>
                    <Text style={{ color: C.textDim, fontWeight: '700' }}>✕</Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              <FlatList
                style={{ marginTop: 10 }}
                data={Object.entries(contacts).filter(([jid, name]) => {
                  if (!contactSearch.trim()) return true;
                  const q = contactSearch.toLowerCase();
                  const num = jid.split('@')[0].split(':')[0];
                  return name.toLowerCase().includes(q) || num.includes(q);
                })}
                keyExtractor={([jid]) => jid}
                renderItem={({ item: [jid, name] }) => {
                  const num = jid.split('@')[0].split(':')[0];
                  const isExcluded = excludedList.includes(num);
                  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
                  return (
                    <TouchableOpacity
                      style={[s.contactItem, isExcluded && s.contactItemSelected]}
                      activeOpacity={0.75}
                      onPress={() => {
                        let list = [...excludedList];
                        if (list.includes(num)) {
                          list = list.filter(n => n !== num);
                        } else {
                          list.push(num);
                        }
                        setExcludedNumbers(list.join(', '));
                      }}
                    >
                      <View style={[s.contactAvatar, isExcluded && { backgroundColor: C.accentSoft }]}>
                        <Text style={[s.contactAvatarText, isExcluded && { color: C.accentLight }]}>{initial}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={s.contactName} numberOfLines={1}>{name}</Text>
                        <Text style={s.contactNum}>+{num}</Text>
                      </View>
                      <View style={[s.checkCircle, isExcluded && s.checkCircleActive]}>
                        {isExcluded && <Text style={{ color: '#fff', fontSize: 14, fontWeight: '800' }}>✓</Text>}
                      </View>
                    </TouchableOpacity>
                  );
                }}
                ListEmptyComponent={
                  <Text style={{ color: C.textMuted, textAlign: 'center', marginTop: 30, marginBottom: 20 }}>
                    No matching contacts found.
                  </Text>
                }
              />

              <TouchableOpacity
                style={s.modalDoneBtn}
                onPress={() => {
                  setContactsModalVisible(false);
                  setContactSearch('');
                  sendConfig(socketRef, nvidiaApiKey, groqApiKey, systemPrompt, excludedNumbers, relationships, isPaused);
                }}
              >
                <Text style={s.saveBtnText}>Done ({excludedList.length} Excluded)</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

      </KeyboardAvoidingView>

      {/* Bottom Navigation Bar */}
      <View style={s.bottomNav}>
        {TABS.map(tab => {
          const active = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[s.navItem, active && s.navItemActive]}
              onPress={() => setActiveTab(tab.key)}
              activeOpacity={0.75}
            >
              <View style={s.navIconWrap}>
                <Text style={[s.navIcon, !active && { opacity: 0.65 }]}>{tab.icon}</Text>
                {tab.key === 'inbox' && activities.length > 0 && (
                  <View style={s.navBadge}>
                    <Text style={s.navBadgeText}>{activities.length > 99 ? '99+' : activities.length}</Text>
                  </View>
                )}
              </View>
              <Text style={[s.navLabel, active && s.navLabelActive]}>{tab.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

// ---- Modern Obsidian & Violet Styles ----
const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 18,
    backgroundColor: C.surface,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  brandAvatar: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: C.accentSoft,
    borderWidth: 1,
    borderColor: C.accent + '44',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandEmoji: { fontSize: 20 },
  headerTitle: { fontSize: 20, fontWeight: '800', color: C.text, letterSpacing: 0.3 },
  headerSubtitle: { fontSize: 11, color: C.textDim, fontWeight: '500' },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    maxWidth: 150,
  },
  statusDot: { width: 7, height: 7, borderRadius: 4, marginRight: 6 },
  statusText: { fontSize: 11, fontWeight: '700' },

  content: { flex: 1 },
  scrollPad: { flex: 1, padding: 16 },

  // Dashboard - QR Card
  qrCard: {
    backgroundColor: C.surface,
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: C.border,
    marginBottom: 18,
  },
  qrHeaderBadge: {
    backgroundColor: C.accentSoft,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    marginBottom: 10,
  },
  qrHeaderBadgeText: { color: C.accentLight, fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  qrTitle: { fontSize: 21, fontWeight: '800', color: C.text, marginBottom: 6 },
  qrSubtitle: { color: C.textDim, fontSize: 12, textAlign: 'center', marginBottom: 18 },
  qrWrapper: { backgroundColor: '#fff', padding: 16, borderRadius: 16 },

  // Dashboard - Hero Card
  heroCard: {
    backgroundColor: C.surface,
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: C.border,
    marginBottom: 14,
  },
  heroTopRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  heroEyebrow: { color: C.accentLight, fontSize: 10, fontWeight: '800', letterSpacing: 1.2, marginBottom: 4 },
  heroTitle: { fontSize: 22, fontWeight: '800', color: C.text, marginBottom: 4 },
  heroSubtitle: { color: C.textDim, fontSize: 13, lineHeight: 18 },
  heroIconBox: {
    width: 56,
    height: 56,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: { height: 1, backgroundColor: C.border, marginVertical: 16 },
  pauseRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pauseTitle: { color: C.text, fontSize: 15, fontWeight: '700' },
  pauseDesc: { color: C.textMuted, fontSize: 12, marginTop: 2 },

  // Dashboard - Stats
  statsRow: { flexDirection: 'row', gap: 10, marginBottom: 20 },
  statCard: {
    flex: 1,
    backgroundColor: C.surface,
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: C.border,
  },
  statNumber: { fontSize: 26, fontWeight: '800' },
  statLabel: { fontSize: 12, color: C.textDim, marginTop: 4, fontWeight: '600' },

  // Dashboard - Controls
  groupLabel: { color: C.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 1.1, marginBottom: 10 },
  actionRow: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  primaryActionBtn: {
    flex: 1,
    backgroundColor: C.accent,
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  dangerActionBtn: {
    flex: 1,
    backgroundColor: C.redSoft,
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: C.red + '44',
  },
  actionEmoji: { fontSize: 22 },
  actionTitle: { color: '#fff', fontSize: 14, fontWeight: '800' },
  actionSub: { color: 'rgba(255,255,255,0.72)', fontSize: 11, marginTop: 1 },

  voiceCard: {
    backgroundColor: C.surface,
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderWidth: 1,
    borderColor: C.border,
  },
  voiceIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: C.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceTitle: { color: C.text, fontSize: 15, fontWeight: '700' },
  voiceSub: { color: C.textDim, fontSize: 12, marginTop: 2 },
  chevron: { color: C.textMuted, fontSize: 26, fontWeight: '400' },

  sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  linkText: { color: C.accentLight, fontSize: 13, fontWeight: '700' },
  miniActivityCard: {
    backgroundColor: C.surface,
    borderRadius: 14,
    padding: 13,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: C.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  miniDotWrap: { width: 10, alignItems: 'center' },
  miniDot: { width: 8, height: 8, borderRadius: 4 },
  miniTitle: { color: C.text, fontSize: 13, fontWeight: '700' },
  miniSub: { color: C.textDim, fontSize: 12, marginTop: 1 },
  miniTime: { color: C.textMuted, fontSize: 11 },

  // Inbox
  sectionTitle: { fontSize: 22, fontWeight: '800', color: C.text, marginBottom: 12 },
  clearChip: {
    backgroundColor: C.surfaceElevated,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
  },
  clearChipText: { color: C.textDim, fontSize: 12, fontWeight: '700' },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
  },
  filterChipActive: { backgroundColor: C.accentSoft, borderColor: C.accent },
  filterChipText: { color: C.textDim, fontSize: 12, fontWeight: '600' },
  filterChipTextActive: { color: C.accentLight, fontWeight: '700' },

  emptyState: { alignItems: 'center', paddingVertical: 64 },
  emptyIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyText: { fontSize: 17, fontWeight: '700', color: C.text },
  emptySubtext: { color: C.textMuted, fontSize: 13, marginTop: 4 },

  activityCard: {
    backgroundColor: C.surface,
    borderRadius: 16,
    padding: 15,
    marginBottom: 12,
    borderLeftWidth: 4,
    borderWidth: 1,
    borderColor: C.border,
  },
  activityHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  avatarSmall: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  avatarSmallText: { fontSize: 14, fontWeight: '800' },
  activityTitle: { fontWeight: '700', color: C.text, fontSize: 14 },
  activityTime: { color: C.textMuted, fontSize: 11, marginTop: 1 },
  priorityPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  priorityPillText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  activityMessage: { color: C.textDim, fontSize: 13, lineHeight: 19 },
  replyPreview: {
    marginTop: 10,
    backgroundColor: C.accentSoft,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: C.accent + '33',
  },
  replyLabel: { color: C.accentLight, fontSize: 10, fontWeight: '800', letterSpacing: 0.8, marginBottom: 3 },
  replyText: { color: C.text, fontSize: 13, lineHeight: 18 },

  // Chat with Luna
  chatContainer: { flex: 1 },
  chatMessages: { flex: 1, backgroundColor: C.bg },
  chatEmpty: { alignItems: 'center', paddingTop: 50, paddingHorizontal: 20 },
  chatHeroCircle: {
    width: 76,
    height: 76,
    borderRadius: 28,
    backgroundColor: C.accentSoft,
    borderWidth: 1,
    borderColor: C.accent + '44',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  chatEmptyTitle: { fontSize: 20, fontWeight: '800', color: C.text, marginBottom: 8 },
  chatEmptyText: { color: C.textDim, fontSize: 13, textAlign: 'center', lineHeight: 19, marginBottom: 22 },
  suggestionsWrap: { gap: 8, width: '100%' },
  suggestionChip: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  suggestionText: { color: C.accentLight, fontSize: 13, fontWeight: '600' },

  chatRow: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: 10 },
  chatRowUser: { justifyContent: 'flex-end' },
  chatRowLuna: { justifyContent: 'flex-start', gap: 8 },
  lunaMsgBadge: {
    width: 28,
    height: 28,
    borderRadius: 10,
    backgroundColor: C.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  chatBubble: { maxWidth: '78%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  chatBubbleLuna: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderBottomLeftRadius: 4,
  },
  chatBubbleUser: { backgroundColor: C.accent, borderBottomRightRadius: 4 },
  chatBubbleText: { color: C.text, fontSize: 14, lineHeight: 20 },
  chatBubbleTextUser: { color: '#fff' },
  chatBubbleTime: { color: C.textMuted, fontSize: 10, marginTop: 4, alignSelf: 'flex-end' },
  chatBubbleTimeUser: { color: 'rgba(255,255,255,0.68)' },

  chatInputRow: {
    flexDirection: 'row',
    padding: 12,
    backgroundColor: C.surface,
    borderTopWidth: 1,
    borderTopColor: C.border,
    alignItems: 'center',
    gap: 10,
  },
  chatInput: {
    flex: 1,
    backgroundColor: C.inputBg,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: C.text,
    fontSize: 14,
    borderWidth: 1,
    borderColor: C.inputBorder,
  },
  chatSendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: C.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatSendText: { color: '#fff', fontSize: 18, fontWeight: '700' },

  // Settings
  toastBanner: {
    backgroundColor: C.greenSoft,
    borderWidth: 1,
    borderColor: C.green + '55',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: 14,
  },
  toastBannerText: { color: '#34D399', fontSize: 13, fontWeight: '700', textAlign: 'center' },
  settingsCard: {
    backgroundColor: C.surface,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: C.border,
    marginBottom: 16,
  },
  settingsCardTitle: { color: C.accentLight, fontSize: 11, fontWeight: '800', letterSpacing: 1.1, marginBottom: 6 },
  label: { fontWeight: '700', marginTop: 12, marginBottom: 6, color: C.text, fontSize: 13 },
  labelHint: { color: C.textMuted, fontSize: 11, marginBottom: 6, marginTop: -2 },
  input: {
    backgroundColor: C.inputBg,
    borderWidth: 1,
    borderColor: C.inputBorder,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    color: C.text,
    marginBottom: 4,
  },
  secretRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  eyeBtn: {
    backgroundColor: C.surfaceElevated,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  eyeBtnText: { color: C.textDim, fontSize: 12, fontWeight: '700' },
  promptHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  resetPromptBtn: {
    backgroundColor: C.surfaceElevated,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  resetPromptText: { color: C.accentLight, fontSize: 11, fontWeight: '700' },
  textArea: {
    backgroundColor: C.inputBg,
    borderWidth: 1,
    borderColor: C.inputBorder,
    borderRadius: 12,
    padding: 14,
    fontSize: 13,
    lineHeight: 19,
    height: 170,
    color: C.text,
  },
  saveBtn: { backgroundColor: C.accent, borderRadius: 16, padding: 16, alignItems: 'center', marginTop: 4 },
  saveBtnText: { color: '#fff', fontSize: 15, fontWeight: '800' },

  // Logs
  logsTopBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: C.surface,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  logsCountText: { color: C.textDim, fontSize: 12, fontWeight: '600' },
  logsContainer: { flex: 1, backgroundColor: '#06080F', padding: 14 },
  logText: { fontFamily: 'monospace', fontSize: 11.5, marginBottom: 4, lineHeight: 17 },

  // Contacts Button & Modal
  contactsBtn: {
    backgroundColor: C.accentSoft,
    borderWidth: 1,
    borderColor: C.accent + '55',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
  },
  contactsBtnText: { color: C.accentLight, fontWeight: '700', fontSize: 13 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(4, 6, 15, 0.85)', justifyContent: 'center', padding: 18 },
  modalContent: {
    backgroundColor: C.surface,
    borderRadius: 22,
    padding: 18,
    maxHeight: '84%',
    borderWidth: 1,
    borderColor: C.border,
  },
  modalHeaderRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  modalTitle: { fontSize: 19, fontWeight: '800', color: C.text },
  modalSubtitle: { fontSize: 12, color: C.textDim, marginTop: 2 },
  modalCloseX: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseXText: { color: C.textDim, fontSize: 14, fontWeight: '800' },
  searchBoxRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  clearSearchBtn: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: C.surfaceElevated,
    borderRadius: 12,
  },
  contactItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: 12,
    marginBottom: 4,
    gap: 12,
  },
  contactItemSelected: { backgroundColor: C.accentSoft },
  contactAvatar: {
    width: 38,
    height: 38,
    borderRadius: 13,
    backgroundColor: C.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contactAvatarText: { color: C.textDim, fontSize: 15, fontWeight: '800' },
  contactName: { color: C.text, fontSize: 15, fontWeight: '600' },
  contactNum: { color: C.textMuted, fontSize: 12, marginTop: 2 },
  checkCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: C.inputBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleActive: { backgroundColor: C.accent, borderColor: C.accent },
  modalDoneBtn: {
    marginTop: 12,
    backgroundColor: C.accent,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },

  // Bottom Navigation
  bottomNav: {
    flexDirection: 'row',
    backgroundColor: C.surface,
    borderTopWidth: 1,
    borderTopColor: C.border,
    paddingVertical: 6,
    paddingHorizontal: 6,
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 12,
  },
  navItemActive: { backgroundColor: C.accentSoft },
  navIconWrap: { position: 'relative', alignItems: 'center', justifyContent: 'center' },
  navIcon: { fontSize: 18 },
  navBadge: {
    position: 'absolute',
    top: -4,
    right: -12,
    backgroundColor: C.accent,
    borderRadius: 8,
    paddingHorizontal: 5,
    paddingVertical: 1,
    minWidth: 16,
    alignItems: 'center',
  },
  navBadgeText: { color: '#fff', fontSize: 9, fontWeight: '800' },
  navLabel: { fontSize: 10, color: C.textMuted, fontWeight: '600', marginTop: 2 },
  navLabelActive: { color: C.accentLight, fontWeight: '800' },
});

export default function App() {
  return <ErrorBoundary><LunaApp /></ErrorBoundary>;
}
