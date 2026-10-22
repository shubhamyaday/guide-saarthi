import { useEffect, useRef, useState } from "react";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";

export type VoiceCfg = { app_id: string; channel: string; uid: number; token: string } | null;
export type VoiceState = "idle" | "permission" | "connecting" | "connected" | "reconnecting" | "error";

let Agora: any = null;
try {
  Agora = require("react-native-agora"); // native module: available only in installed builds, not Expo Go
} catch {
  Agora = null;
}

// Native Agora RTC (react-native-agora). Requires a development/production build.
export function useAgoraVoice(cfg: VoiceCfg, muted: boolean) {
  const [state, setState] = useState<VoiceState>("idle");
  const [remote, setRemote] = useState(false);
  const [error, setError] = useState("");
  const engine = useRef<any>(null);

  useEffect(() => {
    if (!cfg) return;
    let cancelled = false;
    (async () => {
      try {
        let p = await getRecordingPermissionsAsync();
        if (!p.granted && p.canAskAgain) p = await requestRecordingPermissionsAsync();
        if (!p.granted) {
          setState("permission");
          setError("Microphone access is needed for voice calls.");
          return;
        }
        if (!Agora?.createAgoraRtcEngine) throw new Error("Voice audio needs the installed Saarthi app (not available in Expo Go).");
        setState("connecting");
        const e = Agora.createAgoraRtcEngine();
        engine.current = e;
        e.initialize({ appId: cfg.app_id, channelProfile: Agora.ChannelProfileType.ChannelProfileCommunication });
        e.registerEventHandler({
          onJoinChannelSuccess: () => !cancelled && setState("connected"),
          onUserJoined: () => setRemote(true),
          onUserOffline: () => setRemote(false),
          onConnectionStateChanged: (_c: any, st: number) => {
            if (st === 4) setState("reconnecting");
            else if (st === 3) setState("connected");
          },
          onError: (_err: number, msg: string) => setError(msg || "Audio error"),
        });
        e.enableAudio();
        e.joinChannel(cfg.token, cfg.channel, cfg.uid, {
          clientRoleType: Agora.ClientRoleType.ClientRoleBroadcaster,
          publishMicrophoneTrack: true,
          autoSubscribeAudio: true,
        });
      } catch (err: any) {
        if (!cancelled) {
          setState("error");
          setError(err?.message ?? "Could not connect audio");
        }
      }
    })();
    return () => {
      cancelled = true;
      try {
        engine.current?.leaveChannel();
        engine.current?.release();
      } catch {}
      engine.current = null;
    };
  }, [cfg?.channel, cfg?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    engine.current?.muteLocalAudioStream(muted);
  }, [muted]);

  return { state, remote, error };
}
