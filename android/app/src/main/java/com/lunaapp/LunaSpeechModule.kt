package com.lunaapp

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.Locale

class LunaSpeechModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext), RecognitionListener {

  private var speechRecognizer: SpeechRecognizer? = null
  private val mainHandler = Handler(Looper.getMainLooper())

  override fun getName(): String = "LunaSpeech"

  private fun emit(eventName: String, params: WritableMap? = null) {
    if (!reactContext.hasActiveReactInstance()) return
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit(eventName, params)
  }

  @ReactMethod
  fun addListener(eventName: String) {
    // Required for NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required for NativeEventEmitter
  }

  @ReactMethod
  fun isAvailable(promise: Promise) {
    mainHandler.post {
      try {
        promise.resolve(SpeechRecognizer.isRecognitionAvailable(reactContext))
      } catch (e: Exception) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun start(locale: String, promise: Promise) {
    mainHandler.post {
      try {
        if (!SpeechRecognizer.isRecognitionAvailable(reactContext)) {
          promise.reject("NO_RECOGNIZER", "Speech recognition is not available on this device.")
          return@post
        }

        speechRecognizer?.destroy()
        speechRecognizer = SpeechRecognizer.createSpeechRecognizer(reactContext).apply {
          setRecognitionListener(this@LunaSpeechModule)
        }

        val lang = if (locale.isNotBlank()) locale else Locale.getDefault().toString()
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
          putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
          putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
          putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
          putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
          putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1400)
          putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1200)
        }

        speechRecognizer?.startListening(intent)
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("START_FAILED", e.message ?: "Failed to start speech recognizer", e)
      }
    }
  }

  @ReactMethod
  fun stop(promise: Promise) {
    mainHandler.post {
      try {
        speechRecognizer?.stopListening()
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("STOP_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun cancel(promise: Promise) {
    mainHandler.post {
      try {
        speechRecognizer?.cancel()
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("CANCEL_FAILED", e.message, e)
      }
    }
  }

  @ReactMethod
  fun destroy(promise: Promise) {
    mainHandler.post {
      try {
        speechRecognizer?.destroy()
        speechRecognizer = null
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("DESTROY_FAILED", e.message, e)
      }
    }
  }

  override fun onReadyForSpeech(params: Bundle?) {
    emit("LunaSpeechStart")
  }

  override fun onBeginningOfSpeech() {
    emit("LunaSpeechStart")
  }

  override fun onRmsChanged(rmsdB: Float) {}

  override fun onBufferReceived(buffer: ByteArray?) {}

  override fun onEndOfSpeech() {
    emit("LunaSpeechEnd")
  }

  override fun onError(error: Int) {
    val map = Arguments.createMap().apply {
      putInt("code", error)
      putString("message", errorText(error))
    }
    emit("LunaSpeechError", map)
  }

  override fun onResults(results: Bundle?) {
    val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
    val text = matches?.firstOrNull() ?: ""
    val map = Arguments.createMap().apply {
      putString("text", text)
    }
    emit("LunaSpeechResults", map)
  }

  override fun onPartialResults(partialResults: Bundle?) {
    val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
    val text = matches?.firstOrNull() ?: ""
    if (text.isNotEmpty()) {
      val map = Arguments.createMap().apply {
        putString("text", text)
      }
      emit("LunaSpeechPartial", map)
    }
  }

  override fun onEvent(eventType: Int, params: Bundle?) {}

  private fun errorText(code: Int): String = when (code) {
    SpeechRecognizer.ERROR_AUDIO -> "Audio recording error"
    SpeechRecognizer.ERROR_CLIENT -> "Client error"
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission required"
    SpeechRecognizer.ERROR_NETWORK -> "Network error"
    SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Network timeout"
    SpeechRecognizer.ERROR_NO_MATCH -> "No speech matched"
    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "Recognizer busy"
    SpeechRecognizer.ERROR_SERVER -> "Speech server error"
    SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "No speech detected"
    else -> "Speech error ($code)"
  }
}
