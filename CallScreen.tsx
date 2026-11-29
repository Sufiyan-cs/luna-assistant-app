import React, { useEffect, useState, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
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

export default function CallScreen({ socket, onEndCall, callerName = 'Idris', reason }: CallScreenProps) {
  const [callState, setCallState] = useState<'incoming' | 'active'>('incoming');
  const [status, setStatus] = useState('Incoming Call...');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const isProcessing = useRef(false);

  // ── Pulse animation ──────────────────────────────────────────────────────────
  useEffect(() => {
    const loop = callState === 'active'
      ? Animated.loop(
          Animated.sequence([
            Animated.timing(pulseAnim, { toValue: 1.18, duration: 750, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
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

  // ── Call Active Setup ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (callState !== 'active') return;

    Tts.setDefaultRate(0.48);
    Tts.setDefaultPitch(1.0);

    Tts.voices().then(voices => {
      const pick = voices.find(v =>
        v.language?.startsWith('en') && v.name?.toLowerCase().includes('female'),
      ) || voices.find(v => v.language?.startsWith('en'));
      if (pick) Tts.setDefaultVoice(pick.id);
    });

    const onStart = () => setIsSpeaking(true);
    const onFinish = () => {
      setIsSpeaking(false);
      if (!isProcessing.current) startListening();
    };
    const onError = () => setIsSpeaking(false);

    Tts.addEventListener('tts-start', onStart);
    Tts.addEventListener('tts-finish', onFinish);
    Tts.addEventListener('tts-error', onError);

    Voice.onSpeechStart   = () => { setIsListening(true);  setStatus('Listening...'); };
    Voice.onSpeechEnd     = () => { setIsListening(false); setStatus('Thinking...'); };
    Voice.onSpeechResults = onSpeechResult;
    Voice.onSpeechError   = () => {
      setIsListening(false);
      setStatus('Hold button to speak');
    };

    const handleVoiceReply = (data: { text: string }) => {
      isProcessing.current = false;
      setStatus('Luna is speaking...');
      Tts.speak(data.text);
    };
    socket?.on('voice_reply', handleVoiceReply);

    requestMicPermission().then(granted => {
      if (granted) {
        setStatus('Hold button to speak');
        const greet = reason
          ? `Hi Idris, I am calling about ${reason}. How can I help?`
          : `Hi Idris, I am Luna. How can I help you?`;
        Tts.speak(greet);
      } else {
        setStatus('Microphone permission denied');
      }
    });

    return () => {
      Tts.removeAllListeners('tts-start');
      Tts.removeAllListeners('tts-finish');
      Tts.removeAllListeners('tts-error');
      try { Voice.destroy().then(Voice.removeAllListeners); } catch (e) {}
      Tts.stop();
      socket?.off('voice_reply', handleVoiceReply);
    };
  }, [callState, socket]);

  // ── Helpers ───────────────────────────────────────────────────────────────────
  const requestMicPermission = async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return true;
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      { title: 'Microphone', message: 'Luna needs mic access for voice calls.', buttonPositive: 'OK' },
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  };

  const startListening = async () => {
    if (isSpeaking || isProcessing.current || isListening) return;
    try {
      await Voice.start('en-US');
    } catch (e) {
      setStatus('Hold button to speak');
    }
  };

  const stopListening = async () => {
    try { await Voice.stop(); } catch (_) {}
  };

  const onSpeechResult = (event: any) => {
    const transcript: string = event?.value?.[0] || '';
    if (!transcript.trim()) { startListening(); return; }
    isProcessing.current = true;
    setStatus(`You: "${transcript}"`);
    socket?.emit('voice_text', { text: transcript });
  };

  const handleEndCall = async () => {
    try {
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

  // ── UI ────────────────────────────────────────────────────────────────────────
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

      <View style={s.topBadge}>
        <View style={[s.liveDot, { backgroundColor: ringColor }]} />
        <Text style={s.topBadgeText}>
          {callState === 'incoming' ? 'LUNA PRIORITY CALL' : 'VOICE SESSION ACTIVE'}
        </Text>
      </View>

      <View style={s.centerSection}>
        <Animated.View style={[s.outerHalo, { borderColor: ringColor + '33', transform: [{ scale: pulseAnim }] }]}>
          <View style={[s.avatarRing, { borderColor: ringColor }]}>
            <View style={s.avatar}>
              <Text style={s.avatarText}>🌙</Text>
            </View>
          </View>
        </Animated.View>

        <Text style={s.name}>Luna AI</Text>
        <Text style={s.callerLabel}>
          {callState === 'incoming' ? `Regarding: ${callerName}` : `Connected • ${callerName}`}
        </Text>

        {reason ? (
          <View style={s.reasonPill}>
            <Text style={s.reasonText} numberOfLines={2}>{reason}</Text>
          </View>
        ) : null}

        <View style={s.statusBox}>
          <Text style={[s.statusText, { color: ringColor === '#7C5CFF' ? '#A78BFA' : ringColor }]}>
            {status}
          </Text>
        </View>
      </View>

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
          <TouchableOpacity
            style={[s.speakBtn, isListening && s.speakBtnActive]}
            onPressIn={startListening}
            onPressOut={stopListening}
            activeOpacity={0.85}
          >
            <Text style={s.speakBtnText}>{isListening ? '🎙️ Listening…' : '🎤 Hold to Speak'}</Text>
          </TouchableOpacity>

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
    paddingHorizontal: 24,
    paddingVertical: 36,
  },
  topBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#101426',
    borderWidth: 1,
    borderColor: '#1D2340',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  topBadgeText: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  centerSection: {
    alignItems: 'center',
    width: '100%',
  },
  outerHalo: {
    width: 186,
    height: 186,
    borderRadius: 93,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  avatarRing: {
    width: 152,
    height: 152,
    borderRadius: 76,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 132,
    height: 132,
    borderRadius: 66,
    backgroundColor: '#141933',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 56 },
  name: { color: '#F8FAFC', fontSize: 30, fontWeight: '800', letterSpacing: 0.4, marginBottom: 6 },
  callerLabel: { color: '#94A3B8', fontSize: 15, fontWeight: '500', marginBottom: 14 },
  reasonPill: {
    backgroundColor: '#101426',
    borderWidth: 1,
    borderColor: '#1D2340',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginBottom: 18,
    maxWidth: '90%',
  },
  reasonText: { color: '#CBD5E1', fontSize: 13, textAlign: 'center', lineHeight: 18 },
  statusBox: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: 'rgba(124, 92, 255, 0.1)',
  },
  statusText: { fontSize: 14, fontWeight: '600', textAlign: 'center' },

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

  activeCallActions: { alignItems: 'center', width: '100%', gap: 12 },
  speakBtn: {
    backgroundColor: '#7C5CFF',
    paddingVertical: 18,
    borderRadius: 18,
    width: '100%',
    alignItems: 'center',
  },
  speakBtnActive: { backgroundColor: '#10B981' },
  speakBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  endBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.45)',
    paddingVertical: 15,
    borderRadius: 18,
    width: '100%',
    alignItems: 'center',
  },
  endBtnText: { color: '#FCA5A5', fontSize: 15, fontWeight: '700' },
});
