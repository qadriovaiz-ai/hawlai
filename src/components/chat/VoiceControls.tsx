"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square, Volume2, X } from "lucide-react";
import { encodeVoiceWav, speechText, speechVoice, voiceLanguage, VOICE_SECONDS, type VoiceLanguage } from "@/lib/chat/webVoice";
import styles from "./employee.module.css";

type Phase = "idle" | "permission" | "recording" | "transcribing";
type Capture = { controller: AbortController; stream?: MediaStream; recorder?: MediaRecorder; limit?: ReturnType<typeof setTimeout> };

function release(run: Capture) {
  if (run.limit) clearTimeout(run.limit);
  run.stream?.getTracks().forEach((track) => track.stop());
  if (run.recorder && run.recorder.state !== "inactive") {
    run.recorder.onstop = null;
    run.recorder.stop();
  }
}

export function VoiceRecorder({ disabled, onBusy, onTranscript }: {
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onTranscript: (text: string, language?: VoiceLanguage) => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const active = useRef<Capture | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holding = useRef(false);
  const suppressClick = useRef(false);

  useEffect(() => () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    const run = active.current;
    active.current = null;
    if (run) {
      run.controller.abort();
      release(run);
    }
  }, []);

  function finish(run: Capture, message = "") {
    if (active.current !== run) return;
    active.current = null;
    release(run);
    setPhase("idle");
    onBusy(false);
    setError(message);
  }

  function cancel() {
    const run = active.current;
    if (!run) return;
    run.controller.abort();
    finish(run);
  }

  function stop() {
    const run = active.current;
    if (run?.recorder?.state === "recording") run.recorder.stop();
    else if (run && !run.recorder) cancel();
  }

  async function transcribe(run: Capture, recording: Blob) {
    if (active.current !== run) return;
    release(run);
    setPhase("transcribing");
    let audio: AudioContext | undefined;
    try {
      audio = new AudioContext();
      const wav = encodeVoiceWav(await audio.decodeAudioData(await recording.arrayBuffer()));
      if (run.controller.signal.aborted) return;
      const response = await fetch("/api/master-brain/transcribe", {
        method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav, signal: run.controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.text !== "string" || !result.text.trim()) {
        finish(run, typeof result?.error === "string" ? result.error : "I couldn’t transcribe that recording. Try again or type your message.");
        return;
      }
      if (active.current !== run) return;
      finish(run);
      onTranscript(result.text, voiceLanguage(result.language));
    } catch {
      finish(run, "I couldn’t read that recording. Try a short voice note or type your message.");
    } finally {
      if (audio) await audio.close().catch(() => {});
    }
  }

  async function start() {
    if (disabled || active.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined" || typeof AudioContext === "undefined") {
      setError("This browser can’t record here. You can still type.");
      return;
    }
    const run: Capture = { controller: new AbortController() };
    active.current = run;
    setError("");
    setPhase("permission");
    onBusy(true);
    window.speechSynthesis?.cancel();
    try {
      run.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (active.current !== run) {
        release(run);
        return;
      }
      const recorder = new MediaRecorder(run.stream);
      run.recorder = recorder;
      const parts: Blob[] = [];
      let size = 0;
      recorder.ondataavailable = ({ data }) => {
        if (active.current !== run || data.size === 0) return;
        size += data.size;
        if (size > 4 * 1024 * 1024) {
          finish(run, "That recording is too large. Try a shorter voice note.");
          return;
        }
        parts.push(data);
      };
      recorder.onerror = () => finish(run, "The microphone stopped unexpectedly. Try again or type your message.");
      recorder.onstop = () => void transcribe(run, new Blob(parts, { type: recorder.mimeType }));
      recorder.start(1000);
      run.limit = setTimeout(stop, (VOICE_SECONDS - 1) * 1000);
      setPhase("recording");
    } catch (cause) {
      finish(run, cause instanceof DOMException && cause.name === "NotAllowedError"
        ? "Microphone access is off. Allow it in your browser or type your message."
        : "I couldn’t use the microphone. You can still type.");
    }
  }

  function endHold(cancelled = false) {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    if (!holding.current) return;
    holding.current = false;
    suppressClick.current = true;
    if (cancelled) cancel();
    else stop();
  }

  const label = phase === "recording" ? "Stop recording" : phase === "permission" ? "Waiting for microphone" : "Record voice note";
  return (
    <>
      <button type="button" aria-label={label} title={phase === "idle" ? "Hold to speak or tap to start" : label}
        className={styles.voiceButton} data-recording={phase === "recording"}
        disabled={disabled || phase === "transcribing"}
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if (event.button !== 0 || phase !== "idle") return;
          suppressClick.current = false;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          holdTimer.current = setTimeout(() => { holding.current = true; void start(); }, 250);
        }}
        onPointerUp={() => endHold()}
        onPointerCancel={() => endHold(true)}
        onClick={(event) => {
          if (suppressClick.current && event.detail !== 0) { suppressClick.current = false; return; }
          if (phase === "recording" || phase === "permission") stop();
          else void start();
        }}>
        {phase === "recording" ? <Square size={16} /> : phase === "permission" || phase === "transcribing"
          ? <Loader2 size={17} className="animate-spin" /> : <Mic size={19} />}
      </button>
      {(phase !== "idle" || error) && <div className={styles.voiceStatus}>
        <span role={error ? "alert" : "status"}>{error || (phase === "recording" ? "Listening…" : phase === "transcribing" ? "Transcribing…" : "Waiting for microphone…")}</span>
        {phase !== "idle" && <button type="button" onClick={cancel} aria-label="Cancel voice note"><X size={15} /></button>}
      </div>}
    </>
  );
}

export function SpeakReply({ text, language }: { text: string; language?: VoiceLanguage }) {
  const [playing, setPlaying] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  useEffect(() => () => { if (current.current) window.speechSynthesis?.cancel(); }, []);
  const speak = () => {
    const playback = window.speechSynthesis;
    if (!playback) { setUnavailable(true); return; }
    if (playing) {
      playback.cancel();
      current.current = null;
      setPlaying(false);
      return;
    }
    const words = speechText(text);
    const voice = speechVoice(playback.getVoices(), words, language);
    if (!voice || !words || typeof SpeechSynthesisUtterance === "undefined") { setUnavailable(true); return; }
    playback.cancel();
    const utterance = new SpeechSynthesisUtterance(words);
    current.current = utterance;
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.onend = () => { current.current = null; setPlaying(false); };
    utterance.onerror = utterance.onend;
    setUnavailable(false);
    setPlaying(true);
    playback.speak(utterance);
  };
  return <span className={styles.replyVoice}>
    <button type="button" onClick={speak} aria-label={playing ? "Stop reading reply" : "Read reply aloud"}>
      {playing ? <Square size={14} /> : <Volume2 size={15} />}
    </button>
    {unavailable && <span role="status">No matching on-device voice.</span>}
  </span>;
}
