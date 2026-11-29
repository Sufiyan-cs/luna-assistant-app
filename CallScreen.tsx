import React, { useEffect, useState, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  Animated, Easing, PermissionsAndroid, Platform, StatusBar, SafeAreaView,
} from 'react-native';
import Voice from '@react-native-voice/voice';
import Tts from 'react-native-tts';
import { Socket } from 'socket.io-client';

interface CallScreenProps {
  socket: Socket | null;
  onEndCall: () => void;
  callerName?: string;
  reason?: string;
}

interface TranscriptTurn {
  id: string;
  sender: 'idris' | 'luna';
  text: string;
}

export default function CallScreen({ socket, onEndCall, callerName = 'Idris', reason }: CallScreenProps) {
  const [callState, setCallState] = useState<'incoming' | 'active'>('incoming');
  const [status, setStatus] = useState('Incoming Call...');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [autoListen, setAutoListen] = useState(true);
  const [partialText, setPartialText] = useState('');
  const [transcript, setTranscript] = useState<TranscriptTurn[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const isProcessing = useRef(false);
  const isSpeakingRef = useRef(false);
  const isListeningRef = useRef(false);
  const autoListenRef = useRef(true);
  const replyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcriptScrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    autoListenRef.current = autoListen;
  }, [autoListen]);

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
            Animated.timing(pulseAnim, { toValue: 1.16, duration: 750, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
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
    setTranscript(prev => [...prev, { id: `${Date.now()}-${Math.random()}`, sender, text }]);
    setTimeout(() => transcriptScrollRef.current?.scrollToEnd({ animated: true }), 80);
  };

  // ── Call Active Setup ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (callState !== 'active') return;

    socket?.emit('voice_start', { callerName, reason });

    Tts.setDefaultRate(0.5);
    Tts.setDefaultPitch(1.0);

    Tts.voices().then(voices => {
      const pick = voices.find(v =>
        v.language?.startsWith('en') && v.name?.toLowerCase().includes('female'),
      ) || voices.find(v => v.language?.startsWith('en'));
      if (pick) Tts.setDefaultVoice(pick.id);
    }).catch(() => {});

    const onStart = () => {
      isSpeakingRef.current = true;
      setIsSpeaking(true);
    };
    const onFinish = () => {
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      if (!isProcessing.current && autoListenRef.current) {
        setTimeout(() => {
          if (!isSpeakingRef.current && !isProcessing.current) {
            startListening();
          }
        }, 350);
      } else if (!isProcessing.current) {
        setStatus('Tap mic to speak');
      }
    };
    const onError = () => {
      isSpeakingRef.current = false;
      setIsSpeaking(false);
    };

    Tts.addEventListener('tts-start', onStart);
    Tts.addEventListener('tts-finish', onFinish);
    Tts.addEventListener('tts-error', onError);

    Voice.onSpeechStart = () => {
      isListeningRef.current = true;
      setIsListening(true);
      setPartialText('');
      setStatus('Listening...');
    };
    Voice.onSpeechPartialResults = (event: any) => {
      const partial = event?.value?.[0] || '';
      if (partial) setPartialText(partial);
    };
    Voice.onSpeechEnd = () => {
      isListeningRef.current = false;
      setIsListening(false);
      setStatus(isProcessing.current ? 'Thinking...' : 'Processing speech...');
    };
    Voice.onSpeechResults = onSpeechResult;
    Voice.onSpeechError = () => {
      isListeningRef.current = false;
      setIsListening(false);
      setPartialText('');
      if (!isProcessing.current && !isSpeakingRef.current) {
        setStatus('Tap mic to speak');
      }
    };

    const handleVoiceReply = (data: { text: string }) => {
      if (replyTimeoutRef.current) {
        clearTimeout(replyTimeoutRef.current);
        replyTimeoutRef.current = null;
      }
      isProcessing.current = false;
      const reply = (data?.text || '').replace(/sufiyan/gi, 'Idris').trim();
      if (!reply) {
        setStatus('Tap mic to speak');
        return;
      }
      addTurn('luna', reply);
      setStatus('Luna is speaking...');
      Tts.speak(reply);
    };
    socket?.on('voice_reply', handleVoiceReply);

    requestMicPermission().then(granted => {
      if (granted) {
        const cleanReason = reason ? reason.replace(/sufiyan/gi, 'Idris') : '';
        const greet = cleanReason && cleanReason !== 'Voice Assistant Check'
          ? `Hi Idris, I am calling about ${cleanReason}. How can I help?`
          : `Hi Idris, I am Luna. What can I help you with?`;
        addTurn('luna', greet);
        setStatus('Luna is speaking...');
        Tts.speak(greet);
      } else {
        setStatus('Microphone permission denied');
      }
    });

    return () => {
      if (replyTimeoutRef.current) clearTimeout(replyTimeoutRef.current);
      Tts.removeAllListeners('tts-start');
      Tts.removeAllListeners('tts-finish');
      Tts.removeAllListeners('tts-error');
      try { Voice.destroy().then(Voice.removeAllListeners); } catch (e) {}
      Tts.stop();
      socket?.off('voice_reply', handleVoiceReply);
    };
  }, [callState, socket]);

  // ── Helpers ────────────────────────────────────────────────────────────────────
  const requestMicPermission = async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return true;
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      { title: 'Microphone', message: 'Luna needs mic access for voice calls.', buttonPositive: 'OK' },
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  };

  const startListening = async () => {
    if (isSpeakingRef.current || isProcessing.current || isListeningRef.current) return;
    try {
      setPartialText('');
      await Voice.start('en-US');
    } catch (e) {
      isListeningRef.current = false;
      setIsListening(false);
      setStatus('Tap mic to speak');
    }
  };

  const stopListening = async () => {
    try {
      await Voice.stop();
    } catch (_) {}
  };

  const interruptAndSpeak = async () => {
    try {
      Tts.stop();
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      isProcessing.current = false;
      setTimeout(() => startListening(), 150);
    } catch (_) {}
  };

  const onSpeechResult = (event: any) => {
    const said: string = (event?.value?.[0] || '').trim();
    setPartialText('');
    isListeningRef.current = false;
    setIsListening(false);

    if (!said) {
      setStatus('Didn\'t catch that — tap mic to speak');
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
    setStatus('Thinking via NVIDIA AI...');
    socket.emit('voice_text', { text: said });

    if (replyTimeoutRef.current) clearTimeout(replyTimeoutRef.current);
    replyTimeoutRef.current = setTimeout(() => {
      if (isProcessing.current) {
        isProcessing.current = false;
        setStatus('Timed out — tap mic to try again');
      }
    }, 15000);
  };

  const handleEndCall = async () => {
    try {
      if (replyTimeoutRef.current) clearTimeout(replyTimeoutRef.current);
      if (callState === 'active') {
        try { await Voice.stop(); } catch (e) {}
        try { await Voice.destroy(); } catch (e) {}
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
            {callState === 'incoming' ? 'LUNA PRIORITY CALL' : `NVIDIA AI • ${formatTimer(elapsedSec)}`}
          </Text>
        </View>

        {callState === 'active' && (
          <TouchableOpacity
            style={[s.autoListenPill, autoListen && s.autoListenPillOn]}
            onPress={() => setAutoListen(prev => !prev)}
          >
            <Text style={[s.autoListenText, autoListen && { color: '#34D399' }]}>
              {autoListen ? 'Auto-Mic ON' : 'Auto-Mic OFF'}
            </Text>
          </TouchableOpacity>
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
          {callState === 'incoming' ? `Regarding: ${callerName}` : `Speaking with Idris`}
        </Text>

        {reason ? (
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
                <Text style={s.turnLabel}>{item.sender === 'idris' ? 'YOU' : 'LUNA'}</Text>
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
          {isSpeaking ? (
            <TouchableOpacity style={[s.speakBtn, s.interruptBtn]} onPress={interruptAndSpeak} activeOpacity={0.85}>
              <Text style={s.speakBtnText}>🔊 Tap to Interrupt & Speak</Text>
            </TouchableOpacity>
          ) : isListening ? (
            <TouchableOpacity style={[s.speakBtn, s.speakBtnActive]} onPress={stopListening} activeOpacity={0.85}>
              <Text style={s.speakBtnText}>🎙️ Listening… Tap to Send</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={s.speakBtn} onPress={startListening} activeOpacity={0.85}>
              <Text style={s.speakBtnText}>🎤 Tap to Speak</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity style={s.endBtn} onPress={handleEndCall} activeOpacity={0.85}>
            <Text style={s.endBtnText}>End Call</Text>
          </TouchableOpacity>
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
  autoListenPill: {
    backgroundColor: '#101426',
    borderWidth: 1,
    borderColor: '#1D2340',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
  },
  autoListenPillOn: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderColor: 'rgba(16, 185, 129, 0.4)',
  },
  autoListenText: { color: '#64748B', fontSize: 11, fontWeight: '700' },

  headerSection: { alignItems: 'center', width: '100%', marginTop: 6 },
  outerHalo: {
    width: 136,
    height: 136,
    borderRadius: 68,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  avatarRing: {
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: '#141933',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 42 },
  name: { color: '#F8FAFC', fontSize: 24, fontWeight: '800', letterSpacing: 0.3, marginBottom: 2 },
  callerLabel: { color: '#94A3B8', fontSize: 13, fontWeight: '500', marginBottom: 10 },
  reasonPill: {
    backgroundColor: '#101426',
    borderWidth: 1,
    borderColor: '#1D2340',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginBottom: 10,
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
  speakBtn: {
    backgroundColor: '#7C5CFF',
    paddingVertical: 16,
    borderRadius: 16,
    width: '100%',
    alignItems: 'center',
  },
  speakBtnActive: { backgroundColor: '#10B981' },
  interruptBtn: { backgroundColor: '#F59E0B' },
  speakBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  endBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    paddingVertical: 13,
    borderRadius: 16,
    width: '100%',
    alignItems: 'center',
  },
  endBtnText: { color: '#FCA5A5', fontSize: 14, fontWeight: '700' },
});
