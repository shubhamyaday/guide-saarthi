import React, { useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { durationLabel, formatIST, priceLabel, serviceTypeInfo } from "@/src/format";
import { usesNativeTabs } from "@/src/navigation";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, radius, spacing } from "@/src/theme";
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorView, LoadingView, Sheet, StatusBadge, Txt } from "@/src/components/ui";
import { LiveRatesCard } from "@/src/components/LiveRatesCard";

const FILTERS = ["all", "published", "draft", "unpublished", "archived"];

export default function Services() {
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const prof = useQuery({ queryKey: ["expert-profile"], queryFn: () => api("/expert/profile") });
  const svcs = useQuery({ queryKey: ["expert-services"], queryFn: () => api<any[]>("/expert/services") });
  const [filter, setFilter] = useState("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [archiveId, setArchiveId] = useState<string | null>(null);

  const approved = prof.data?.status === "approved";
  const list = (svcs.data ?? []).filter((s) => filter === "all" || s.status === filter);

  const setStatus = async (id: string, status: string) => {
    setBusyId(id);
    try {
      await api(`/expert/services/${id}/status`, { method: "POST", body: { status } });
      await queryClient.invalidateQueries({ queryKey: ["expert-services"] });
      toast(`Service ${status}`, "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.pad}>
          <Txt variant="title">My services</Txt>
        </View>
        {approved && (
          <ChipRow>
            {FILTERS.map((f) => (
              <Chip key={f} testID={`services-filter-${f}`} label={f.charAt(0).toUpperCase() + f.slice(1)} selected={filter === f} onPress={() => setFilter(f)} />
            ))}
          </ChipRow>
        )}
      </View>
      {prof.isLoading || svcs.isLoading ? (
        <LoadingView />
      ) : prof.isError || svcs.isError ? (
        <ErrorView onRetry={() => (prof.refetch(), svcs.refetch())} />
      ) : !approved ? (
        <EmptyState
          testID="services-not-approved"
          icon="lock-closed-outline"
          title="Available after approval"
          message="Service management unlocks once the Saarthi team approves your profile. Complete your profile in the meantime."
          action={<Button testID="services-go-profile-button" title="Complete profile" small variant="ghost" onPress={() => router.push("/my-profile")} />}
        />
      ) : (
        <FlatList
          testID="services-list"
          data={list}
          keyExtractor={(s) => s.id}
          ListHeaderComponent={approved ? <View style={{ marginBottom: spacing.md }}><LiveRatesCard /></View> : undefined}
          contentContainerStyle={[styles.list, { paddingBottom: bottomChrome + 96 }]}
          ListEmptyComponent={
            <EmptyState
              testID="services-empty-state"
              icon="sparkles-outline"
              title={filter === "all" ? "No services added yet" : `No ${filter} services`}
              message="Create a service with your own price so customers can discover you."
            />
          }
          renderItem={({ item: s }) => {
            const info = serviceTypeInfo(s.service_type);
            const dur = durationLabel(s);
            return (
              <Card testID={`my-service-${s.id}`}>
                <View style={styles.between}>
                  <View style={{ flexDirection: "row", gap: spacing.sm }}>
                    <StatusBadge status={s.status} testID={`my-service-status-${s.id}`} />
                    {s.hidden && <Badge label="Hidden by admin" tone="error" />}
                  </View>
                  <Txt variant="h3" color={colors.link}>
                    {priceLabel(s)}
                  </Txt>
                </View>
                <Txt variant="h3">{s.title}</Txt>
                <Txt variant="caption">
                  {info.short} · {s.category_name}
                  {dur ? ` · ${dur}` : ""}
                </Txt>
                {s.hidden && !!s.moderation_reason && (
                  <Txt variant="caption" color={colors.error}>
                    Reason: {s.moderation_reason}
                  </Txt>
                )}
                <Txt variant="caption">Updated {formatIST(s.updated_at)}</Txt>
                {s.status !== "archived" && (
                  <View style={styles.actions}>
                    <Button testID={`my-service-edit-${s.id}`} title="Edit" small variant="ghost" icon="create-outline" onPress={() => router.push(`/service-editor/${s.id}`)} />
                    {s.status === "published" ? (
                      <Button testID={`my-service-unpublish-${s.id}`} title="Unpublish" small variant="secondary" loading={busyId === s.id} onPress={() => setStatus(s.id, "unpublished")} />
                    ) : (
                      <Button testID={`my-service-publish-${s.id}`} title="Publish" small variant="success" loading={busyId === s.id} onPress={() => setStatus(s.id, "published")} />
                    )}
                    <Button testID={`my-service-archive-${s.id}`} title="Archive" small variant="danger" onPress={() => setArchiveId(s.id)} />
                  </View>
                )}
              </Card>
            );
          }}
        />
      )}
      {approved && (
        <View style={[styles.fab, { bottom: bottomChrome + spacing.lg }]}>
          <Button testID="services-create-button" title="New service" icon="add" onPress={() => router.push("/service-editor/new")} />
        </View>
      )}
      <Sheet visible={!!archiveId} onClose={() => setArchiveId(null)} title="Archive service?" testID="archive-confirm-sheet">
        <Txt variant="body">Archived services are removed from the marketplace permanently and can no longer be edited.</Txt>
        <Button
          testID="archive-confirm-button"
          title="Archive"
          variant="danger"
          onPress={() => {
            const id = archiveId!;
            setArchiveId(null);
            setStatus(id, "archived");
          }}
        />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  pad: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xs },
  list: { padding: spacing.lg, gap: spacing.md, maxWidth: 720, width: "100%", alignSelf: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  fab: { position: "absolute", right: spacing.lg, borderRadius: radius.pill },
});
