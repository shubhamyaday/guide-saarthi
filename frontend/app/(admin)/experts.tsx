import React, { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api, mediaUrl } from "@/src/api";
import { formatIST } from "@/src/format";
import { usesNativeTabs } from "@/src/navigation";
import { colors, spacing } from "@/src/theme";
import { Avatar, Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorView, Field, LoadingView, StatusBadge, Txt } from "@/src/components/ui";

const FILTERS = ["", "pending", "approved", "rejected", "suspended"];

export default function AdminExperts() {
  const params = useLocalSearchParams<{ status?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const [status, setStatus] = useState(params.status ?? "");
  const [q, setQ] = useState("");
  useEffect(() => {
    if (params.status !== undefined) setStatus(params.status);
  }, [params.status]);
  const list = useQuery({ queryKey: ["admin-experts", status, q], queryFn: () => api<any[]>(`/admin/experts?status=${status}&q=${encodeURIComponent(q)}`) });

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.pad}>
          <View style={styles.between}>
            <Txt variant="title">Experts</Txt>
            <Button testID="experts-create-button" title="Create" small icon="add" onPress={() => router.push("/admin/create-expert")} />
          </View>
          <Field testID="experts-search-input" placeholder="Search name, email or title" value={q} onChangeText={setQ} autoCapitalize="none" />
        </View>
        <ChipRow>
          {FILTERS.map((f) => (
            <Chip key={f || "all"} testID={`experts-filter-${f || "all"}`} label={f ? f.charAt(0).toUpperCase() + f.slice(1) : "All"} selected={status === f} onPress={() => setStatus(f)} />
          ))}
        </ChipRow>
      </View>
      {list.isLoading ? (
        <LoadingView />
      ) : list.isError ? (
        <ErrorView onRetry={() => list.refetch()} />
      ) : (
        <FlatList
          testID="admin-experts-list"
          data={list.data}
          keyExtractor={(e) => e.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.list, { paddingBottom: bottomChrome + spacing.xl }]}
          ListEmptyComponent={<EmptyState testID="admin-experts-empty" icon="people-outline" title="No experts" message="Create an expert account to get started." />}
          renderItem={({ item: e }) => (
            <Pressable testID={`admin-expert-row-${e.id}`} onPress={() => router.push(`/admin/expert/${e.id}`)}>
              <Card style={styles.row}>
                <Avatar uri={mediaUrl(e.photo_url, true)} name={e.full_name} size={48} />
                <View style={{ flex: 1, gap: 3 }}>
                  <Txt variant="h3" numberOfLines={1}>
                    {e.full_name}
                  </Txt>
                  <Txt variant="caption" numberOfLines={1}>
                    {e.email}
                  </Txt>
                  <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                    <StatusBadge status={e.status} />
                    {e.verified && <Badge label="Verified" tone="gold" />}
                    {e.account_status === "suspended" && <Badge label="Login disabled" tone="error" />}
                    {e.must_change_password && <Badge label="Temp password" tone="info" />}
                  </View>
                  <Txt variant="caption">
                    {e.service_count} services · Last login {formatIST(e.last_login_at)}
                  </Txt>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Card>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  pad: { paddingHorizontal: spacing.lg, gap: spacing.md, paddingBottom: spacing.xs },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  list: { padding: spacing.lg, gap: spacing.md, maxWidth: 900, width: "100%", alignSelf: "center" },
  row: { flexDirection: "row", alignItems: "center" },
});
