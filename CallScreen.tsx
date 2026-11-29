import React, { useEffect, useState, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  Animated, Easing, PermissionsAndroid, Platform, StatusBar, SafeAreaView,
  NativeModules, NativeEventEmitter,
} from 'react-native';
import Tts from 'react-native-tts';
import { Socket } from 'socket.io-client';

const { LunaSpeech } = NativeModules;

interface CallScreenProps {
  socket: Socket | null;
  onEndCall: () => void;
  callerName?: string;
  reason?: string;
  autoStart?: boolean;
}

interface TranscriptTurn {
  id: string;
  sender: 'idris' | 'luna';
  text: string;
}

export default function CallScreen({
  socket,
  onEndCall,
  callerName = 'Idris',
  reason,
  autoStart = false,
}: CallScreenProps) {
  const [callState, setCallState] = useState<'incoming' | 'active'>(autoStart ? 'active' : 'incoming');
  const [status, setStatus] = useState(autoStart ? 'Connecting call...' : 'Incoming Call...');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [partialText, setPartialText] = useState('');
  const [transcript, setTranscript] = useState<TranscriptTurn[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const isMountedRef = useRef(true);
  const isProcessing = useRef(false);
  const isSpeakingRef = useRef(false);
  const isListeningRef = useRef(false);
  const isMutedRef = useRef(false);
  const replyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listenRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcriptScrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // ── Call Timer ────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (callState !== 'active') return;
    setElapsedSec(0);
    const interval = setInterval(() => setElapsedSec(prev => prev + 1), 1000);
    return () => clearInterval(interval);
  }, [callState]);

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  // ── Pulse animation ───────────────────────────────────────────────────────────
  useEffect(() => {
    const loop = callState === 'active'
      ? Animated.loop(
          Animated.sequence([
            Animated.timing(pulseAnim, { toValue: 1.15, duration: 750, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
            Animated.timing(pulseAnim, { toValue: 1,    duration: 750, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
          ]),
        )
      : Animated.loop(
          Animated.sequence([
            Animated.timing(pulseAnim, { toValue: 1.1, duration: 420, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
            Animated.timing(pulseAnim, { toValue: 1,   duration: 420, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
          ]),
        );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim, callState]);

  const addTurn = (sender: 'idris' | 'luna', text: string) => {
    if (!isMountedRef.current) return;
    setTranscript(prev => [...prev, { id: `${Date.now()}-${Math.random()}`, sender, text }]);
    setTimeout(() => transcriptScrollRef.current?.scrollToEnd({ animated: true }), 80);
  };

  const scheduleAutoListen = (delayMs = 350) => {
    if (listenRetryRef.current) clearTimeout(listenRetryRef.current);
    listenRetryRef.current = setTimeout(() => {
      if (!isMountedRef.current || isMutedRef.current || isSpeakingRef.current || isProcessing.current) return;
      startListening();
    }, delayMs);
  };

  // ── Call Active Setup ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (callState !== 'active') return;

    socket?.emit('voice_start', { callerName, reason });

    const onTtsStart = () => {
      isSpeakingRef.current = true;
      setIsSpeaking(true);
    };
    const onTtsFinish = () => {
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      if (!isProcessing.current && !isMutedRef.current) {
        scheduleAutoListen(300);
      } else if (isMutedRef.current) {
        setStatus('Mic Muted');
      }
    };
    const onTtsDoneOrErr = () => {
      isSpeakingRef.current = false;
      setIsSpeaking(false);
    };

    Tts.addEventListener('tts-start', onTtsStart);
    Tts.addEventListener('tts-finish', onTtsFinish);
    Tts.addEventListener('tts-cancel', onTtsDoneOrErr);
    Tts.addEventListener('tts-error', onTtsDoneOrErr);

    const speechEmitter = LunaSpeech ? new NativeEventEmitter(LunaSpeech) : null;
    const subStart = speechEmitter?.addListener('LunaSpeechStart', () => {
      isListeningRef.current = true;
      setIsListening(true);
      setPartialText('');
      setStatus('Listening… speak naturally');
    });
    const subPartial = speechEmitter?.addListener('LunaSpeechPartial', (ev: { text?: string }) => {
      if (ev?.text) setPartialText(ev.text);
    });
    const subEnd = speechEmitter?.addListener('LunaSpeechEnd', () => {
      isListeningRef.current = false;
      setIsListening(false);
      if (isProcessing.current) {
        setStatus('Thinking via NVIDIA AI…');
      }
    });
    const subResults = speechEmitter?.addListener('LunaSpeechResults', (ev: { text?: string }) => {
      handleSpeechText(ev?.text || '');
    });
    const subError = speechEmitter?.addListener('LunaSpeechError', (ev: { code?: number; message?: string }) => {
      isListeningRef.current = false;
      setIsListening(false);
      setPartialText('');

      const code = Number(ev?.code || 0);
      if (!isMutedRef.current && !isSpeakingRef.current && !isProcessing.current) {
        if (code === 9) {
          setStatus('Microphone permission required');
        } else if (code === 6 || code === 7 || code === 8 || code === 5) {
          // Timeout / no match / busy / client -> seamlessly keep listening
          setStatus('Listening…');
          scheduleAutoListen(450);
        } else {
          setStatus(`Listening retry (${ev?.message || code})…`);
          scheduleAutoListen(900);
        }
      }
    });

    const handleVoiceReply = (data: { text: string }) => {
      if (replyTimeoutRef.current) {
        clearTimeout(replyTimeoutRef.current);
        replyTimeoutRef.current = null;
      }
      isProcessing.current = false;
      const reply = (data?.text || '').replace(/sufiyan/gi, 'Idris').trim();
      if (!reply) {
        scheduleAutoListen(300);
        return;
      }
      addTurn('luna', reply);
      setStatus('Luna is speaking…');
      Tts.speak(reply);
    };
    socket?.on('voice_reply', handleVoiceReply);

    const initCall = async () => {
      const granted = await requestMicPermission();
      if (!isMountedRef.current) return;
      if (!granted) {
        setStatus('Microphone permission denied');
        return;
      }

      if (!LunaSpeech) {
        setStatus('Native speech module unavailable');
        return;
      }

      try {
        const available = await LunaSpeech.isAvailable();
        if (!available) {
          setStatus('Install/enable Google Speech Services to use voice');
        }
      } catch (_) {}

      try {
        await Tts.getInitStatus();
        await Tts.setDefaultRate(0.5);
        await Tts.setDefaultPitch(1.0);
        const voices = await Tts.voices();
        const pick = voices.find(v =>
          v.language?.startsWith('en') && v.name?.toLowerCase().includes('female'),
        ) || voices.find(v => v.language?.startsWith('en'));
        if (pick) await Tts.setDefaultVoice(pick.id);
      } catch (_) {}

      if (!isMountedRef.current) return;
      const cleanReason = reason ? reason.replace(/sufiyan/gi, 'Idris') : '';
      const greet = cleanReason && cleanReason !== 'Voice Assistant Check'
        ? `Hi Idris, I am calling about ${cleanReason}. How can I help?`
        : `Hi Idris, I am Luna. What can I help you with?`;

      addTurn('luna', greet);
      setStatus('Luna is speaking…');
      Tts.speak(greet);
    };

    initCall();

    return () => {
      if (replyTimeoutRef.current) clearTimeout(replyTimeoutRef.current);
      if (listenRetryRef.current) clearTimeout(listenRetryRef.current);
      Tts.removeAllListeners('tts-start');
      Tts.removeAllListeners('tts-finish');
      Tts.removeAllListeners('tts-cancel');
      Tts.removeAllListeners('tts-error');
      subStart?.remove();
      subPartial?.remove();
      subEnd?.remove();
      subResults?.remove();
      subError?.remove();
      try { LunaSpeech?.destroy(); } catch (e) {}
      Tts.stop();
      socket?.off('voice_reply', handleVoiceReply);
    };
  }, [callState, socket]);

  // ── Helpers ────────────────────────────────────────────────────────────────────
  const requestMicPermission = async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return true;
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      { title: 'Microphone', message: 'Luna needs mic access for live voice calls.', buttonPositive: 'OK' },
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  };

  const startListening = async () => {
    if (
      !isMountedRef.current ||
      !LunaSpeech ||
      isMutedRef.current ||
      isSpeakingRef.current ||
      isProcessing.current ||
      isListeningRef.current
    ) {
      return;
    }
    try {
      setPartialText('');
      await LunaSpeech.start('en-US');
    } catch (e: any) {
      isListeningRef.current = false;
      setIsListening(false);
      setStatus(`Speech error: ${e?.message || 'Retrying…'}`);
      scheduleAutoListen(1200);
    }
  };

  const toggleMute = async () => {
    const nextMuted = !isMutedRef.current;
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);

    if (nextMuted) {
      if (listenRetryRef.current) clearTimeout(listenRetryRef.current);
      try { await LunaSpeech?.cancel(); } catch (_) {}
      isListeningRef.current = false;
      setIsListening(false);
      setPartialText('');
      setStatus('Mic Muted');
    } else {
      setStatus('Mic Active…');
      if (!isSpeakingRef.current && !isProcessing.current) {
        scheduleAutoListen(150);
      }
    }
  };

  const interruptLuna = async () => {
    try {
      Tts.stop();
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      isProcessing.current = false;
      if (isMutedRef.current) {
        isMutedRef.current = false;
        setIsMuted(false);
      }
      scheduleAutoListen(180);
    } catch (_) {}
  };

  const handleSpeechText = (rawText: string) => {
    const said = rawText.trim();
    setPartialText('');
    isListeningRef.current = false;
    setIsListening(false);

    if (!said) {
      scheduleAutoListen(350);
      return;
    }

    addTurn('idris', said);
    if (!socket || !socket.connected) {
      const offlineMsg = 'Not connected to the server right now.';
      addTurn('luna', offlineMsg);
      Tts.speak(offlineMsg);
      return;
    }

    isProcessing.current = true;
    setStatus('Thinking via NVIDIA AI…');
    socket.emit('voice_text', { text: said });

    if (replyTimeoutRef.current) clearTimeout(replyTimeoutRef.current);
    replyTimeoutRef.current = setTimeout(() => {
      if (isProcessing.current && isMountedRef.current) {
        isProcessing.current = false;
        setStatus('Response timed out — listening again…');
        scheduleAutoListen(400);
      }
    }, 15000);
  };

  const handleEndCall = async () => {
    try {
      if (replyTimeoutRef.current) clearTimeout(replyTimeoutRef.current);
      if (listenRetryRef.current) clearTimeout(listenRetryRef.current);
      if (callState === 'active') {
        try { await LunaSpeech?.cancel(); } catch (e) {}
        try { await LunaSpeech?.destroy(); } catch (e) {}
        Tts.stop();
      }
    } catch (e) {
      console.log('Error ending call', e);
    } finally {
      onEndCall();
    }
  };

  const handleAcceptCall = () => {
    setCallState('active');
    setStatus('Connecting...');
  };

  const ringColor = callState === 'incoming'
    ? '#7C5CFF'
    : isMuted
      ? '#64748B'
      : isListening
        ? '#10B981'
        : isSpeaking
          ? '#F59E0B'
          : '#7C5CFF';

  return (
    <SafeAreaView style={s.container}>
      <StatusBar barStyle="light-content" backgroundColor="#070913" />

      {/* Top Call Status Pill */}
      <View style={s.topRow}>
        <View style={s.topBadge}>
          <View style={[s.liveDot, { backgroundColor: ringColor }]} />
          <Text style={s.topBadgeText}>
            {callState === 'incoming' ? 'LUNA PRIORITY CALL' : `LIVE VOICE • ${formatTimer(elapsedSec)}`}
          </Text>
        </View>

        {callState === 'active' && (
          <View style={s.handsFreeBadge}>
            <Text style={s.handsFreeText}>NVIDIA AI</Text>
          </View>
        )}
      </View>

      {/* Avatar & Status */}
      <View style={s.headerSection}>
        <Animated.View style={[s.outerHalo, { borderColor: ringColor + '33', transform: [{ scale: pulseAnim }] }]}>
          <View style={[s.avatarRing, { borderColor: ringColor }]}>
            <View style={s.avatar}>
              <Text style={s.avatarText}>🌙</Text>
            </View>
          </View>
        </Animated.View>

        <Text style={s.name}>Luna AI</Text>
        <Text style={s.callerLabel}>
          {callState === 'incoming' ? `Regarding: ${callerName}` : `Hands-Free Call • Idris`}
        </Text>

        {reason && reason !== 'Voice Assistant Check' ? (
          <View style={s.reasonPill}>
            <Text style={s.reasonText} numberOfLines={2}>{reason.replace(/sufiyan/gi, 'Idris')}</Text>
          </View>
        ) : null}

        <View style={s.statusBox}>
          <Text style={[s.statusText, { color: ringColor === '#7C5CFF' ? '#A78BFA' : ringColor }]}>
            {status}
          </Text>
        </View>
      </View>

      {/* Live Transcript (Active Call Only) */}
      {callState === 'active' && (
        <View style={s.transcriptBox}>
          <ScrollView
            ref={transcriptScrollRef}
            contentContainerStyle={{ padding: 12, gap: 8 }}
            showsVerticalScrollIndicator={false}
          >
            {transcript.map(item => (
              <View
                key={item.id}
                style={[
                  s.turnBubble,
                  item.sender === 'idris' ? s.turnIdris : s.turnLuna,
                ]}
              >
                <Text style={s.turnLabel}>{item.sender === 'idris' ? 'IDRIS' : 'LUNA'}</Text>
                <Text style={s.turnText}>{item.text}</Text>
              </View>
            ))}
            {partialText ? (
              <View style={[s.turnBubble, s.turnIdris, { opacity: 0.7 }]}>
                <Text style={s.turnLabel}>HEARING…</Text>
                <Text style={s.turnText}>{partialText}</Text>
              </View>
            ) : null}
          </ScrollView>
        </View>
      )}

      {/* Bottom Controls */}
      {callState === 'incoming' ? (
        <View style={s.actionRow}>
          <TouchableOpacity style={[s.callBtn, s.declineBtn]} onPress={handleEndCall} activeOpacity={0.85}>
            <Text style={s.callBtnIcon}>✕</Text>
            <Text style={s.callBtnText}>Decline</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.callBtn, s.acceptBtn]} onPress={handleAcceptCall} activeOpacity={0.85}>
            <Text style={s.callBtnIcon}>📞</Text>
            <Text style={s.callBtnText}>Answer</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={s.activeCallActions}>
          {isSpeaking && (
            <TouchableOpacity style={s.interruptBtn} onPress={interruptLuna} activeOpacity={0.85}>
              <Text style={s.speakBtnText}>🔊 Interrupt Luna & Speak</Text>
            </TouchableOpacity>
          )}

          <View style={s.callControlsRow}>
            <TouchableOpacity
              style={[s.muteBtn, isMuted && s.muteBtnMuted]}
              onPress={toggleMute}
              activeOpacity={0.85}
            >
              <Text style={s.muteBtnText}>{isMuted ? '🔇 Unmute Mic' : isListening ? '🎙️ Mic Live' : '🎤 Mic On'}</Text>
            </TouchableOpacity>

            <TouchableOpacity style={s.endBtn} onPress={handleEndCall} activeOpacity={0.85}>
              <Text style={s.endBtnText}>📵 End Call</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#070913',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 24,
  },
  topRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#101426',
    borderWidth: 1,
    borderColor: '#1D2340',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, marginRight: 7 },
  topBadgeText: { color: '#94A3B8', fontSize: 11, fontWeight: '700', letterSpacing: 0.9 },
  handsFreeBadge: {
    backgroundColor: 'rgba(124, 92, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.35)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
  },
  handsFreeText: { color: '#A78BFA', fontSize: 11, fontWeight: '800' },

  headerSection: { alignItems: 'center', width: '100%', marginTop: 6 },
  outerHalo: {
    width: 132,
    height: 132,
    borderRadius: 66,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  avatarRing: {
    width: 108,
    height: 108,
    borderRadius: 54,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: '#141933',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 40 },
  name: { color: '#F8FAFC', fontSize: 24, fontWeight: '800', letterSpacing: 0.3, marginBottom: 2 },
  callerLabel: { color: '#94A3B8', fontSize: 13, fontWeight: '500', marginBottom: 8 },
  reasonPill: {
    backgroundColor: '#101426',
    borderWidth: 1,
    borderColor: '#1D2340',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginBottom: 8,
    maxWidth: '92%',
  },
  reasonText: { color: '#CBD5E1', fontSize: 12, textAlign: 'center', lineHeight: 17 },
  statusBox: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(124, 92, 255, 0.1)',
  },
  statusText: { fontSize: 13, fontWeight: '700', textAlign: 'center' },

  transcriptBox: {
    flex: 1,
    width: '100%',
    backgroundColor: '#0B0F1E',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#1D2340',
    marginVertical: 14,
  },
  turnBubble: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    maxWidth: '88%',
  },
  turnLuna: {
    alignSelf: 'flex-start',
    backgroundColor: '#14182D',
    borderWidth: 1,
    borderColor: '#232B4D',
  },
  turnIdris: {
    alignSelf: 'flex-end',
    backgroundColor: 'rgba(124, 92, 255, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.4)',
  },
  turnLabel: { color: '#94A3B8', fontSize: 9, fontWeight: '800', letterSpacing: 0.8, marginBottom: 2 },
  turnText: { color: '#F8FAFC', fontSize: 13, lineHeight: 18 },

  actionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
    gap: 16,
  },
  callBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 18,
    flexDirection: 'row',
    gap: 8,
  },
  acceptBtn: { backgroundColor: '#10B981' },
  declineBtn: { backgroundColor: '#EF4444' },
  callBtnIcon: { color: '#FFF', fontSize: 18, fontWeight: '800' },
  callBtnText: { color: '#FFF', fontSize: 16, fontWeight: '700' },

  activeCallActions: { alignItems: 'center', width: '100%', gap: 10 },
  interruptBtn: {
    backgroundColor: '#F59E0B',
    paddingVertical: 14,
    borderRadius: 16,
    width: '100%',
    alignItems: 'center',
  },
  speakBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  callControlsRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 12,
  },
  muteBtn: {
    flex: 1,
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.45)',
    paddingVertical: 15,
    borderRadius: 16,
    alignItems: 'center',
  },
  muteBtnMuted: {
    backgroundColor: '#161B33',
    borderColor: '#232B4D',
  },
  muteBtnText: { color: '#F8FAFC', fontSize: 14, fontWeight: '800' },
  endBtn: {
    flex: 1,
    backgroundColor: '#EF4444',
    paddingVertical: 15,
    borderRadius: 16,
    alignItems: 'center',
  },
  endBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
