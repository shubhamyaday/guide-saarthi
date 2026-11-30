import React, { useEffect, useRef, useState } from "react";
import { FlatList, Linking, Platform, StyleSheet, TextInput, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { formatIST, formatPaise, newRequestId } from "@/src/format";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, fonts, radius, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { Badge, Button, Card, IconButton, LoadingView, ScreenHeader, Sheet, Field, Txt } from "@/src/components/ui";
import { useAgoraVoice } from "@/src/voice/useAgoraVoice";
import { SessionReview } from "@/src/components/Reviews";

const END_LABEL: Record<string, string> = {
  rejected: "Declined by expert", cancelled: "Cancelled", missed: "No answer", ended: "Session ended", billing_failed: "Billing needs review",
};
const DARK = "#141B2E";
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

function SessionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [s, setS] = useState<any>(null);
  const [muted, setMuted] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(false);
  const [reason, setReason] = useState("");
  const lastMsg = useRef("");

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await api(`/sessions/${id}/ping`, { method: "POST" });
        if (alive) setS(r);
      } catch (e: any) {
        if (alive && e.status === 404) toast("Session not found", "error");
      }
    };
    tick();
    const t = setInterval(tick, 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [id, toast]);

  const open = s && ["ringing", "active"].includes(s.status);
  const msgs = useQuery({
    queryKey: ["msgs", s?.conversation_id],
    queryFn: () => api(`/conversations/${s.conversation_id}/messages`),
    enabled: !!s?.conversation_id && s.kind === "chat",
    refetchInterval: open ? 2500 : false,
  });
  const rtc = useQuery({ queryKey: ["rtc", id], queryFn: () => api(`/sessions/${id}/rtc-token`), enabled: s?.kind === "voice" && s?.status === "active", retry: false, staleTime: 50 * 60 * 1000 });
  const voice = useAgoraVoice(s?.kind === "voice" && s?.status === "active" && rtc.data ? rtc.data : null, muted);

  const act = async (action: string) => {
    setBusy(true);
    try {
      setS(await api(`/sessions/${id}/action`, { method: "POST", body: { action } }));
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    const cid = newRequestId();
    lastMsg.current = cid;
    setText("");
    try {
      await api(`/conversations/${s.conversation_id}/messages`, { method: "POST", body: { text: t, client_msg_id: cid } });
      msgs.refetch();
    } catch (e: any) {
      setText(t);
      toast(e.message, "error");
    }
  };

  const submitReport = async () => {
    try {
      await api(`/conversations/${s.conversation_id}/report`, { method: "POST", body: { reason, block: true } });
      setReport(false);
      toast("Reported and blocked", "success");
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  if (!s) return <View style={[styles.root, { backgroundColor: colors.surface }]}><LoadingView /></View>;
  const role = user?.id === s.expert_id ? "expert" : "customer";
  const other = role === "customer" ? s.expert_name : s.customer_name;
  const ended = !open;

  const statusLine =
    s.status === "ringing"
      ? role === "customer" ? "Ringing… waiting for the expert to accept" : `Incoming ${s.kind} request`
      : s.status === "active"
        ? s.billing_start ? `Live · ${mmss(s.elapsed ?? 0)}` : "Connecting… billing starts when both are connected"
        : END_LABEL[s.status] ?? s.status;

  const controls = (
    <View style={styles.controls}>
      {s.status === "ringing" && role === "expert" && (
        <>
          <Button testID="session-accept" title="Accept" variant="success" loading={busy} onPress={() => act("accept")} style={{ flex: 1 }} />
          <Button testID="session-reject" title="Decline" variant="danger" loading={busy} onPress={() => act("reject")} style={{ flex: 1 }} />
        </>
      )}
      {s.status === "ringing" && role === "customer" && <Button testID="session-cancel" title="Cancel request" variant="danger" loading={busy} onPress={() => act("cancel")} style={{ flex: 1 }} />}
      {s.status === "active" && <Button testID="session-end" title={s.kind === "voice" ? "End call" : "End chat"} variant="danger" icon="call" loading={busy} onPress={() => act("end")} style={{ flex: 1 }} />}
    </View>
  );

  const receipt = !ended ? null : (
    <Card testID="session-receipt">
      <Txt variant="h3">{END_LABEL[s.status] ?? s.status}</Txt>
      <Txt variant="caption">Ref {s.ref} · {formatIST(s.requested_at)}</Txt>
      <Txt variant="body">Billed time: {mmss(s.billed_seconds ?? 0)} at {formatPaise(s.rate)}/min</Txt>
      <Txt variant="h3" color={colors.link} testID="session-charge">Charged: {formatPaise(s.charge ?? 0)}</Txt>
      {!!s.end_reason && <Txt variant="caption">Reason: {s.end_reason.replace(/_/g, " ")}</Txt>}
      {role === "expert" && s.earning && (
        <Txt variant="caption">Commission {s.earning.commission.rate}% ({formatPaise(s.earning.commission.amount)}) · Preliminary earnings {formatPaise(s.earning.net)} · not yet paid out</Txt>
      )}
      {role === "customer" && <SessionReview sessionId={s.id} />}
      <Button testID="session-done" title="Done" small variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
    </Card>
  );

  if (s.kind === "voice") {
    return (
      <View style={[styles.root, { backgroundColor: DARK, paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg }]}>
        <View style={styles.callTop}>
          <View style={styles.avatar}><Ionicons name="person" size={56} color="#F4C45E" /></View>
          <Txt variant="title" color="#FFF8EA" testID="call-other-name">{other}</Txt>
          <Txt variant="body" color="#C9D3EA" testID="call-status">{statusLine}</Txt>
          <Txt variant="caption" color="#9AA6C4">{formatPaise(s.rate)}/min · {s.service_title}</Txt>
          {s.warn && <Badge label={`Low balance · ${mmss(s.remaining)} left`} tone="error" testID="call-low-balance" />}
          {s.status === "active" && rtc.isError && (
            <Txt variant="caption" color="#F4C45E" style={{ textAlign: "center" }} testID="call-audio-unavailable">
              Audio not connected: {(rtc.error as any)?.message}
            </Txt>
          )}
          {s.status === "active" && rtc.data && (
            <Txt variant="caption" color={voice.state === "connected" ? "#9FE0B5" : "#F4C45E"} style={{ textAlign: "center" }} testID="call-audio-state">
              {voice.state === "connected" ? (voice.remote ? "Audio connected" : "Audio connected · waiting for the other side") : voice.state === "reconnecting" ? "Reconnecting audio…" : voice.state === "connecting" ? "Connecting audio…" : voice.error || "Audio idle"}
            </Txt>
          )}
          {voice.state === "permission" && Platform.OS !== "web" && (
            <Button testID="call-open-settings" title="Open Settings" small variant="ghost" onPress={() => Linking.openSettings()} />
          )}
        </View>
        {ended ? <View style={{ padding: spacing.lg }}>{receipt}</View> : (
          <View style={{ paddingHorizontal: spacing.lg, gap: spacing.lg }}>
            {s.status === "active" && (
              <View style={{ flexDirection: "row", justifyContent: "center" }}>
                <IconButton testID="call-mute" icon={muted ? "mic-off" : "mic"} color={muted ? colors.error : "#29233A"} onPress={() => setMuted(!muted)} style={{ width: 64, height: 64, borderRadius: 32 }} />
              </View>
            )}
            {controls}
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.surface }]}>
      <ScreenHeader title={other ?? "Chat"} subtitle={statusLine} right={<IconButton testID="chat-report" icon="flag-outline" onPress={() => setReport(true)} />} />
      <View style={styles.banner}>
        <Txt variant="caption" testID="chat-billing-banner">
          {s.status === "active" ? `Paid chat · ${formatPaise(s.rate)}/min${s.warn ? ` · Low balance: ${mmss(s.remaining)} left` : ""}` : "Conversation history (free, read-only). Start a paid chat to send messages."}
        </Txt>
      </View>
      <FlatList
        testID="chat-messages"
        data={[...(msgs.data?.messages ?? [])].reverse()}
        inverted
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
        ListFooterComponent={ended && receipt ? receipt : undefined}
        renderItem={({ item: m }) => {
          const mine = m.sender_id === user?.id;
          return (
            <View style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
              <Txt variant="body" color={mine ? colors.onBrand : colors.onSurface}>{m.text}</Txt>
              <Txt variant="caption" color={mine ? "#DCE6F7" : colors.muted}>
                {formatIST(m.created_at).split(", ")[1]}{mine ? (m.read_at ? " · Read" : " · Delivered") : ""}
              </Txt>
            </View>
          );
        }}
      />
      <KeyboardStickyView offset={{ opened: insets.bottom }}>
        <View style={[styles.composer, { paddingBottom: insets.bottom + spacing.sm }]}>
          {s.status === "active" && !msgs.data?.blocked ? (
            <View style={styles.inputRow}>
              <TextInput testID="chat-input" style={styles.input} placeholder="Type a message" placeholderTextColor={colors.muted} value={text} onChangeText={setText} multiline maxLength={2000} />
              <IconButton testID="chat-send" icon="send" color={colors.link} onPress={send} />
            </View>
          ) : null}
          {open && controls}
        </View>
      </KeyboardStickyView>
      <Sheet visible={report} onClose={() => setReport(false)} title="Report & block" testID="chat-report-sheet">
        <Field testID="chat-report-reason" label="What happened?" value={reason} onChangeText={setReason} />
        <Button testID="chat-report-submit" title="Report and block" variant="danger" disabled={reason.trim().length < 3} onPress={submitReport} />
      </Sheet>
    </View>
  );
}

export default function Page() {
  return (
    <Guard roles={["customer", "expert"]}>
      <SessionScreen />
    </Guard>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  callTop: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, paddingHorizontal: spacing.xl },
  avatar: { width: 120, height: 120, borderRadius: 60, backgroundColor: "#22304F", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#F4C45E" },
  controls: { flexDirection: "row", gap: spacing.md },
  banner: { backgroundColor: colors.purpleSoft, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  bubble: { maxWidth: "80%", padding: spacing.md, borderRadius: radius.md, gap: 2 },
  mine: { alignSelf: "flex-end", backgroundColor: colors.link },
  theirs: { alignSelf: "flex-start", backgroundColor: colors.surfaceSecondary, borderWidth: 1, borderColor: colors.border },
  composer: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm, backgroundColor: colors.scrim, borderTopWidth: 1, borderTopColor: colors.border },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceSecondary, paddingHorizontal: spacing.md, paddingVertical: 10, fontFamily: fonts.text, fontSize: 15, color: colors.onSurface },
});
