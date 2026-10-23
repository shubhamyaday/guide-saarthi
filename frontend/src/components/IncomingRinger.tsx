import React, { useEffect, useState } from "react";
import { Modal, Platform, StyleSheet, Vibration, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter } from "expo-router";
import { setAudioModeAsync, useAudioPlayer } from "expo-audio";
import * as Notifications from "expo-notifications";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { formatPaise } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, radius, spacing } from "@/src/theme";
import { Button, Txt } from "@/src/components/ui";

const RING = require("../../assets/sounds/ring.wav");

// Expert-only: rings (sound + vibration) while any call or chat request is ringing.
// Stops automatically as soon as the request is accepted, declined, cancelled by the customer or times out.
export function IncomingRinger() {
  const { user } = useAuth();
  const isExpert = user?.role === "expert" && !user.must_change_password;
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const player = useAudioPlayer(RING);
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["sessions-open"],
    queryFn: () => api<any[]>("/sessions?scope=open"),
    enabled: isExpert,
    refetchInterval: 2000,
    refetchIntervalInBackground: false,
  });
  const ringing = isExpert ? (q.data ?? []).filter((s) => s.status === "ringing") : [];
  const top = ringing[0];
  const isRinging = !!top;

  useEffect(() => {
    setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
  }, []);

  useEffect(() => {
    if (isRinging) {
      player.loop = true;
      player.seekTo(0);
      player.play();
      if (Platform.OS !== "web") Vibration.vibrate([0, 900, 700], true);
    } else {
      player.pause();
      if (Platform.OS !== "web") {
        Vibration.cancel();
        Notifications.dismissAllNotificationsAsync().catch(() => {}); // clear the ringing push once accepted/cancelled
      }
    }
    return () => {
      if (Platform.OS !== "web") Vibration.cancel();
    };
  }, [isRinging, player]);

  const act = async (action: "accept" | "reject") => {
    setBusy(action);
    try {
      await api(`/sessions/${top.id}/action`, { method: "POST", body: { action } });
      await q.refetch();
      if (action === "accept") router.push(`/session/${top.id}`);
    } catch (e: any) {
      toast(e.message, "error");
      q.refetch();
    } finally {
      setBusy(null);
    }
  };

  const onSessionScreen = top && pathname === `/session/${top.id}`;
  if (!isRinging || onSessionScreen) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => {}}>
      <View style={styles.backdrop} testID="incoming-ringer">
        <View style={styles.card}>
          <View style={styles.icon}>
            <Ionicons name={top.kind === "voice" ? "call" : "chatbubbles"} size={34} color={colors.onBrandPrimary} />
          </View>
          <Txt variant="title" style={{ textAlign: "center" }} testID="incoming-ringer-title">
            Incoming {top.kind === "voice" ? "call" : "chat"}
          </Txt>
          <Txt variant="h3" style={{ textAlign: "center" }}>{top.customer_name}</Txt>
          <Txt variant="caption" style={{ textAlign: "center" }}>{top.service_title} · {formatPaise(top.rate)}/min</Txt>
          {ringing.length > 1 && <Txt variant="caption">+{ringing.length - 1} more waiting</Txt>}
          <View style={styles.row}>
            <Button testID="incoming-ringer-decline" title="Decline" variant="danger" loading={busy === "reject"} style={{ flex: 1 }} onPress={() => act("reject")} />
            <Button testID="incoming-ringer-accept" title="Accept" variant="success" loading={busy === "accept"} style={{ flex: 1 }} onPress={() => act("accept")} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay, alignItems: "center", justifyContent: "center", padding: spacing.xl },
  card: { width: "100%", maxWidth: 380, backgroundColor: colors.surfaceSecondary, borderRadius: radius.lg, padding: spacing.xl, gap: spacing.md, alignItems: "center" },
  icon: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.brandPrimary, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", gap: spacing.md, alignSelf: "stretch", marginTop: spacing.sm },
});
