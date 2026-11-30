import React, { useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST } from "@/src/format";
import { colors, spacing } from "@/src/theme";
import { V_STATUS } from "@/src/components/ops";
import { Badge, Card, Chip, ChipRow, EmptyState, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

export default function Verifications() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState("submitted");
  const q = useQuery({ queryKey: ["admin-verifications", status], queryFn: () => api<any[]>(`/admin/verifications?status=${status}`) });
  return (
    <View style={styles.root}>
      <ScreenHeader title="Verification reviews" subtitle="Identity & credential checks" />
      <ChipRow style={{ paddingVertical: spacing.sm }}>
        {["submitted", "needs_info", "approved", "rejected", "revoked", ""].map((s) => <Chip key={s || "all"} testID={`verif-filter-${s || "all"}`} label={s ? V_STATUS[s].label : "All"} selected={status === s} onPress={() => setStatus(s)} />)}
      </ChipRow>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.link} />}>
        {q.isLoading ? <LoadingView /> : (q.data ?? []).length === 0 ? <EmptyState testID="verif-empty" icon="shield-checkmark-outline" title="Nothing to review" /> : (q.data ?? []).map((v) => (
          <Pressable key={v.expert_id} testID={`verif-row-${v.expert_id}`} onPress={() => router.push(`/admin/verification/${v.expert_id}`)}>
            <Card style={styles.row}>
              <View style={{ flex: 1 }}>
                <Txt variant="h3">{v.expert_name}</Txt>
                <Txt variant="caption">{v.documents.length} document(s) · submitted {formatIST(v.submitted_at)}</Txt>
              </View>
              <Badge label={V_STATUS[v.status]?.label ?? v.status} tone={V_STATUS[v.status]?.tone ?? "neutral"} />
            </Card>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
  row: { flexDirection: "row", alignItems: "center" },
});
