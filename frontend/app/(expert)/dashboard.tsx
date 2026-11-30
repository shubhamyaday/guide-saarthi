import React, { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api, mediaUrl } from "@/src/api";
import { useAuth } from "@/src/auth";
import { formatIST } from "@/src/format";
import { usesNativeTabs } from "@/src/navigation";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Avatar, Button, Card, ErrorView, LoadingView, StatusBadge, ToggleRow, Txt } from "@/src/components/ui";

const STATUS_COPY: Record<string, string> = {
  pending: "Your profile is under review by the Saarthi team. Complete every section so we can approve you faster.",
  approved: "You're approved. Publish services to appear in the customer marketplace.",
  rejected: "Your application was not approved. Please contact the Saarthi team for details.",
  suspended: "Your expert profile is suspended and hidden from customers. Please contact the Saarthi team.",
};

export default function Dashboard() {
  const { signOut } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const prof = useQuery({ queryKey: ["expert-profile"], queryFn: () => api("/expert/profile") });
  const svcs = useQuery({ queryKey: ["expert-services"], queryFn: () => api<any[]>("/expert/services") });
  const incoming = useQuery({ queryKey: ["sessions-open"], queryFn: () => api<any[]>("/sessions?scope=open"), refetchInterval: 4000 });
  const [busy, setBusy] = useState(false);

  const p = prof.data;
  const checklist = p
    ? [
        { label: "Profile photo", done: !!p.photo_url },
        { label: "Professional title", done: !!p.title },
        { label: "Biography", done: (p.bio ?? "").length >= 30 },
        { label: "Languages", done: p.languages?.length > 0 },
        { label: "Categories", done: p.categories?.length > 0 },
        { label: "Specializations", done: p.specializations?.length > 0 },
      ]
    : [];
  const doneCount = checklist.filter((c) => c.done).length;
  const counts: Record<string, number> = (svcs.data ?? []).reduce((acc: Record<string, number>, s: any) => ({ ...acc, [s.status]: (acc[s.status] ?? 0) + 1 }), {});

  const toggleAvailable = async (v: boolean) => {
    setBusy(true);
    try {
      await api("/expert/availability", { method: "PUT", body: { available_now: v } });
      queryClient.setQueryData(["expert-profile"], { ...p, available_now: v });
      toast(v ? "You're shown as available now" : "You're shown as offline", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Txt variant="title">Expert dashboard</Txt>
      </View>
      {prof.isLoading ? (
        <LoadingView />
      ) : prof.isError ? (
        <ErrorView onRetry={() => prof.refetch()} />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: bottomChrome + spacing.xl }]}
          refreshControl={<RefreshControl tintColor={colors.link} refreshing={prof.isRefetching} onRefresh={() => void (prof.refetch(), svcs.refetch())} />}
        >
          <Card style={styles.row}>
            <Avatar uri={mediaUrl(p.photo_url, true)} name={p.full_name} size={64} />
            <View style={{ flex: 1, gap: 4 }}>
              <Txt variant="h2" testID="expert-dashboard-name">
                {p.full_name}
              </Txt>
              <Txt variant="caption">{p.email}</Txt>
              <View style={{ flexDirection: "row", gap: spacing.sm }}>
                <StatusBadge status={p.status} testID="expert-dashboard-status" />
                {p.verified ? <StatusBadge status="verified" /> : null}
              </View>
            </View>
          </Card>

          {(incoming.data ?? []).map((s) => (
            <Card key={s.id} testID={`incoming-session-${s.id}`} style={{ borderColor: colors.link, borderWidth: 1.5 }}>
              <Txt variant="h3">{s.status === "ringing" ? `Incoming ${s.kind === "voice" ? "call" : "chat"} from ${s.customer_name}` : `Ongoing ${s.kind} with ${s.customer_name}`}</Txt>
              <Txt variant="caption">{s.service_title} · ₹{(s.rate / 100).toFixed(2)}/min</Txt>
              <Button testID={`incoming-open-${s.id}`} title={s.status === "ringing" ? "Respond" : "Open"} small onPress={() => router.push(`/session/${s.id}`)} />
            </Card>
          ))}
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <Button testID="expert-monetization-button" title="Monetization" small variant="secondary" icon="trending-up-outline" style={{ flex: 1 }} onPress={() => router.push("/monetization")} />
            <Button testID="expert-sessions-button" title="Calls & chats" small variant="ghost" icon="call-outline" style={{ flex: 1 }} onPress={() => router.push("/sessions")} />
          </View>
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <Button testID="expert-earnings-button" title="Earnings" small variant="ghost" icon="stats-chart-outline" style={{ flex: 1 }} onPress={() => router.push("/earnings")} />
            <Button testID="expert-payouts-button" title="Payouts" small variant="ghost" icon="cash-outline" style={{ flex: 1 }} onPress={() => router.push("/payouts")} />
          </View>
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <Button testID="expert-growth-button" title="Growth" small variant="ghost" icon="megaphone-outline" style={{ flex: 1 }} onPress={() => router.push("/growth")} />
            <Button testID="expert-verification-button" title="Verification" small variant="ghost" icon="shield-checkmark-outline" style={{ flex: 1 }} onPress={() => router.push("/verification")} />
          </View>

          <Card testID="expert-status-card">
            <Txt variant="h3">Account status</Txt>
            <Txt variant="body">{STATUS_COPY[p.status]}</Txt>
            <Txt variant="caption">
              Verification: {p.verified ? "Verified by Saarthi" : "Not yet verified — submit documents in Verification"} · Updated {formatIST(p.updated_at)}
            </Txt>
          </Card>

          {p.status === "approved" && (
            <Card>
              <ToggleRow
                testID="expert-available-now-toggle"
                label="Available now"
                caption="Show customers that you're online right now"
                value={!!p.available_now}
                onChange={(v) => !busy && toggleAvailable(v)}
              />
            </Card>
          )}

          <Card testID="expert-profile-checklist">
            <View style={styles.between}>
              <Txt variant="h3">Profile completeness</Txt>
              <Txt variant="label" color={colors.link}>
                {doneCount}/{checklist.length}
              </Txt>
            </View>
            {checklist.map((c) => (
              <View key={c.label} style={styles.check}>
                <Ionicons name={c.done ? "checkmark-circle" : "ellipse-outline"} size={18} color={c.done ? colors.success : colors.muted} />
                <Txt variant="body">{c.label}</Txt>
              </View>
            ))}
            <Button testID="expert-edit-profile-button" title="Edit profile" small variant="ghost" onPress={() => router.push("/my-profile")} />
          </Card>

          <Card>
            <Txt variant="h3">Services</Txt>
            <View style={styles.stats}>
              {["published", "draft", "unpublished", "archived"].map((k) => (
                <View key={k} style={styles.stat} testID={`expert-services-count-${k}`}>
                  <Txt variant="title">{counts[k] ?? 0}</Txt>
                  <Txt variant="caption">{k.charAt(0).toUpperCase() + k.slice(1)}</Txt>
                </View>
              ))}
            </View>
            <Button testID="expert-manage-services-button" title="Manage services" small variant="secondary" onPress={() => router.push("/services")} />
          </Card>

          <Card>
            <Button testID="expert-change-password-button" title="Change password" variant="secondary" icon="key-outline" onPress={() => router.push("/change-password")} />
            <Button
              testID="expert-logout-button"
              title="Sign out"
              variant="danger"
              icon="log-out-outline"
              onPress={async () => {
                await signOut();
                router.replace("/login");
              }}
            />
          </Card>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.divider },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 720, width: "100%", alignSelf: "center" },
  row: { flexDirection: "row", alignItems: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  check: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  stats: { flexDirection: "row", justifyContent: "space-between" },
  stat: { alignItems: "center", flex: 1 },
});
