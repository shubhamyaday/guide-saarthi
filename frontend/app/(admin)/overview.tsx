import React from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { formatIST } from "@/src/format";
import { usesNativeTabs } from "@/src/navigation";
import { colors, radius, spacing } from "@/src/theme";
import { Button, Card, EmptyState, ErrorView, IconButton, LoadingView, SectionHeader, StatusBadge, Txt } from "@/src/components/ui";

function Kpi({ label, value, icon, testID, onPress }: { label: string; value: number; icon: any; testID: string; onPress?: () => void }) {
  return (
    <Pressable testID={testID} onPress={onPress} style={({ pressed }) => [styles.kpi, { opacity: pressed ? 0.85 : 1 }]}>
      <Ionicons name={icon} size={20} color={colors.brandPrimary} />
      <Txt variant="title">{value}</Txt>
      <Txt variant="caption">{label}</Txt>
    </Pressable>
  );
}

export default function Overview() {
  const { signOut } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const sum = useQuery({ queryKey: ["admin-summary"], queryFn: () => api("/admin/summary") });
  const pending = useQuery({ queryKey: ["admin-experts", "pending", ""], queryFn: () => api<any[]>("/admin/experts?status=pending") });
  const s = sum.data;

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Image source={require("../../assets/images/logo.png")} style={{ width: 40, height: 40 }} contentFit="contain" />
        <View style={{ flex: 1 }}>
          <Txt variant="h2">Saarthi Admin</Txt>
          <Txt variant="caption">Control centre</Txt>
        </View>
        <IconButton
          testID="admin-logout-button"
          icon="log-out-outline"
          onPress={async () => {
            await signOut();
            router.replace("/login");
          }}
        />
      </View>
      {sum.isLoading ? (
        <LoadingView />
      ) : sum.isError ? (
        <ErrorView onRetry={() => sum.refetch()} />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: bottomChrome + spacing.xl }]}
          refreshControl={<RefreshControl tintColor={colors.brandPrimary} refreshing={sum.isRefetching} onRefresh={() => (sum.refetch(), pending.refetch())} />}
        >
          <View style={styles.grid}>
            <Kpi testID="kpi-customers" label="Customers" value={s.customers} icon="person-outline" onPress={() => router.push("/admin/customers")} />
            <Kpi testID="kpi-experts" label="Experts" value={s.experts} icon="people-outline" onPress={() => router.push("/experts")} />
            <Kpi testID="kpi-pending" label="Pending" value={s.expert_status.pending} icon="hourglass-outline" onPress={() => router.push({ pathname: "/experts", params: { status: "pending" } })} />
            <Kpi testID="kpi-approved" label="Approved" value={s.expert_status.approved} icon="checkmark-circle-outline" onPress={() => router.push({ pathname: "/experts", params: { status: "approved" } })} />
            <Kpi testID="kpi-rejected" label="Rejected" value={s.expert_status.rejected} icon="close-circle-outline" onPress={() => router.push({ pathname: "/experts", params: { status: "rejected" } })} />
            <Kpi testID="kpi-suspended" label="Suspended" value={s.expert_status.suspended} icon="ban-outline" onPress={() => router.push({ pathname: "/experts", params: { status: "suspended" } })} />
            <Kpi testID="kpi-services-published" label="Live services" value={s.services_published} icon="sparkles-outline" onPress={() => router.push("/catalog")} />
            <Kpi testID="kpi-services-hidden" label="Hidden services" value={s.services_hidden} icon="eye-off-outline" onPress={() => router.push("/catalog")} />
          </View>
          <Txt variant="caption">Updated {formatIST(s.generated_at)}</Txt>

          <View style={styles.actions}>
            <Button testID="admin-create-expert-button" title="Create expert" icon="person-add-outline" style={{ flex: 1 }} onPress={() => router.push("/admin/create-expert")} />
            <Button testID="admin-support-settings-button" title="Support" icon="call-outline" variant="secondary" style={{ flex: 1 }} onPress={() => router.push("/admin/support")} />
          </View>

          <SectionHeader title="Pending applications" />
          {pending.isLoading ? (
            <LoadingView />
          ) : (pending.data ?? []).length === 0 ? (
            <Card>
              <EmptyState testID="admin-no-pending" icon="checkmark-done-outline" title="No pending approvals" message="New expert accounts awaiting review will appear here." />
            </Card>
          ) : (
            (pending.data ?? []).slice(0, 6).map((e) => (
              <Pressable key={e.id} testID={`admin-pending-${e.id}`} onPress={() => router.push(`/admin/expert/${e.id}`)}>
                <Card style={styles.row}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt variant="h3">{e.full_name}</Txt>
                    <Txt variant="caption">{e.email}</Txt>
                    <Txt variant="caption">Created {formatIST(e.created_at)}</Txt>
                  </View>
                  <StatusBadge status={e.status} />
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </Card>
              </Pressable>
            ))
          )}

          <Card testID="admin-future-controls">
            <Txt variant="h3">Coming in later phases</Txt>
            <Txt variant="body">Payments, wallet, commission plans, promotions, bookings and consultation sessions will be managed here.</Txt>
          </Card>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.divider },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 900, width: "100%", alignSelf: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  kpi: {
    flexGrow: 1,
    flexBasis: "45%",
    padding: spacing.lg,
    gap: 2,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actions: { flexDirection: "row", gap: spacing.md },
  row: { flexDirection: "row", alignItems: "center" },
});
