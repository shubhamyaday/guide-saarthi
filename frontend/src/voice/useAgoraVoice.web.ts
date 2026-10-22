import { useEffect, useRef, useState } from "react";

export type VoiceCfg = { app_id: string; channel: string; uid: number; token: string } | null;
export type VoiceState = "idle" | "permission" | "connecting" | "connected" | "reconnecting" | "error";

// Browser Agora RTC (agora-rtc-sdk-ng). The browser shows its own microphone prompt on join.
export function useAgoraVoice(cfg: VoiceCfg, muted: boolean) {
  const [state, setState] = useState<VoiceState>("idle");
  const [remote, setRemote] = useState(false);
  const [error, setError] = useState("");
  const mic = useRef<any>(null);

  useEffect(() => {
    if (!cfg) return;
    let client: any;
    let cancelled = false;
    (async () => {
      try {
        setState("connecting");
        const AgoraRTC = (await import("agora-rtc-sdk-ng")).default;
        AgoraRTC.setLogLevel(3);
        client = AgoraRTC.createClient({ mode: "rtc", codec: "vp8" });
        client.on("user-published", async (u: any, kind: string) => {
          await client.subscribe(u, kind);
          if (kind === "audio") {
            u.audioTrack?.play();
            setRemote(true);
          }
        });
        client.on("user-left", () => setRemote(false));
        client.on("connection-state-change", (cur: string) => {
          if (cur === "RECONNECTING") setState("reconnecting");
          else if (cur === "CONNECTED") setState("connected");
        });
        await client.join(cfg.app_id, cfg.channel, cfg.token, cfg.uid);
        const track = await AgoraRTC.createMicrophoneAudioTrack();
        if (cancelled) return track.close();
        mic.current = track;
        await client.publish([track]);
        setState("connected");
      } catch (e: any) {
        if (cancelled) return;
        const denied = /permission|NotAllowed/i.test(String(e?.message ?? e?.name));
        setState(denied ? "permission" : "error");
        setError(denied ? "Microphone access was blocked. Allow it in your browser's site settings and rejoin." : e?.message ?? "Could not connect audio");
      }
    })();
    return () => {
      cancelled = true;
      mic.current?.close();
      mic.current = null;
      client?.leave().catch(() => {});
    };
  }, [cfg?.channel, cfg?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    mic.current?.setEnabled(!muted);
  }, [muted]);

  return { state, remote, error };
}
