import React, { useState } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Stars } from "@/src/components/Reviews";
import { Badge, Button, Card, Field, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

export default function AdminReviews() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState("");
  const [reason, setReason] = useState<Record<string, string>>({});
  const list = useQuery({ queryKey: ["admin-reviews", q], queryFn: () => api<any[]>(`/admin/reviews?q=${encodeURIComponent(q)}`) });
  const toggle = async (r: any) => {
    try {
      await api(`/admin/reviews/${r.id}/visibility`, { method: "POST", body: { hidden: !r.hidden, reason: reason[r.id] ?? "" } });
      list.refetch();
      toast(r.hidden ? "Review restored" : "Review hidden", "success");
    } catch (e: any) {
      toast(e.message, "error");
    }
  };
  return (
    <View style={styles.root}>
      <ScreenHeader title="Reviews" subtitle="Moderate customer reviews" />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
        refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} tintColor={colors.link} />}>
        <Field testID="admin-review-search" placeholder="Search expert, session ref or text" value={q} onChangeText={setQ} />
        {!list.data ? <LoadingView /> : list.data.length === 0 ? <Txt variant="caption">No reviews yet.</Txt> : list.data.map((r) => (
          <Card key={r.id} testID={`admin-review-${r.id}`}>
            <View style={styles.between}>
              <Txt variant="h3" style={{ flex: 1 }}>{r.expert_name} · {r.customer_display}</Txt>
              {r.hidden ? <Badge label="Hidden" tone="error" /> : <Stars value={r.rating} size={14} />}
            </View>
            {!!r.comment && <Txt variant="body">{r.comment}</Txt>}
            <Txt variant="caption">{r.session_ref} · {r.kind} · {formatIST(r.created_at)}{r.hidden_reason ? ` · Hidden: ${r.hidden_reason}` : ""}</Txt>
            {!r.hidden && <Field testID={`admin-review-reason-${r.id}`} placeholder="Reason for hiding (abuse, personal data…)" value={reason[r.id] ?? ""} onChangeText={(v) => setReason({ ...reason, [r.id]: v })} />}
            <Button testID={`admin-review-toggle-${r.id}`} title={r.hidden ? "Restore" : "Hide"} small variant={r.hidden ? "ghost" : "danger"}
              disabled={!r.hidden && (reason[r.id] ?? "").length < 5} onPress={() => toggle(r)} />
          </Card>
        ))}
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
});
