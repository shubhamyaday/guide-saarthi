import React from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { formatIST, formatPaise } from "@/src/format";
import { colors, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { Badge, Card, EmptyState, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

function Sessions() {
  const router = useRouter();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["sessions"], queryFn: () => api<any[]>("/sessions"), refetchInterval: 5000 });
  return (
    <View style={styles.root}>
      <ScreenHeader title="Calls & chats" subtitle={user?.role === "admin" ? "Session history & billing reconciliation" : "Session history"} />
      {q.isLoading ? <LoadingView /> : (
        <FlatList
          data={q.data}
          keyExtractor={(s) => s.id}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]}
          ListEmptyComponent={<EmptyState icon="call-outline" title="No sessions yet" />}
          renderItem={({ item: s }) => (
            <Pressable testID={`session-row-${s.id}`} disabled={user?.role === "admin"} onPress={() => router.push(`/session/${s.id}`)}>
              <Card>
                <View style={styles.between}>
                  <Badge label={`${s.kind === "voice" ? "Voice" : "Chat"} · ${s.status}`} tone={s.status === "ended" ? "success" : s.status === "active" || s.status === "ringing" ? "info" : "neutral"} />
                  <Txt variant="h3" color={colors.link}>{formatPaise(s.charge ?? 0)}</Txt>
                </View>
                <Txt variant="h3">{user?.role === "customer" ? s.expert_name : user?.role === "expert" ? s.customer_name : `${s.customer_name} → ${s.expert_name}`}</Txt>
                <Txt variant="caption">{s.ref} · {formatIST(s.requested_at)} · {Math.round((s.billed_seconds ?? 0) / 60)} min @ {formatPaise(s.rate)}/min</Txt>
                {s.earning && user?.role !== "customer" && (
                  <Txt variant="caption">Commission {s.earning.commission.rate}% ({s.earning.commission.basis.replace(/_/g, " ")}) · Expert {formatPaise(s.earning.net)}</Txt>
                )}
              </Card>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

export default function Page() {
  return <Guard><Sessions /></Guard>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  list: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
});
