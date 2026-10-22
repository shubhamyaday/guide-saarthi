import React, { useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { api } from "@/src/api";
import { priceLabel, serviceTypeInfo } from "@/src/format";
import { usesNativeTabs } from "@/src/navigation";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorView, Field, LoadingView, Sheet, StatusBadge, ToggleRow, Txt } from "@/src/components/ui";

const SVC_FILTERS = ["", "published", "draft", "unpublished", "archived", "hidden"];

export default function Catalog() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const [tab, setTab] = useState<"categories" | "services">("categories");
  const [svcFilter, setSvcFilter] = useState("");
  const cats = useQuery({ queryKey: ["admin-categories"], queryFn: () => api<any[]>("/admin/categories") });
  const svcs = useQuery({ queryKey: ["admin-services", svcFilter], queryFn: () => api<any[]>(`/admin/services?status=${svcFilter}`), enabled: tab === "services" });
  const settings = useQuery({ queryKey: ["admin-settings"], queryFn: () => api("/admin/settings") });
  const featured: string[] = settings.data?.featured_service_ids ?? [];

  const [editCat, setEditCat] = useState<any>(null);
  const [hideSvc, setHideSvc] = useState<any>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const saveCat = async () => {
    if (!editCat || editCat.name.trim().length < 2) {
      toast("Enter a category name", "error");
      return;
    }
    setBusy(true);
    try {
      const body = { name: editCat.name.trim(), description: editCat.description ?? "", icon: editCat.icon || "sparkles-outline", active: !!editCat.active, order: Number(editCat.order) || 100 };
      if (editCat.id) await api(`/admin/categories/${editCat.id}`, { method: "PUT", body });
      else await api("/admin/categories", { method: "POST", body });
      await queryClient.invalidateQueries({ queryKey: ["admin-categories"] });
      queryClient.invalidateQueries({ queryKey: ["categories"] });
      setEditCat(null);
      toast("Category saved", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const moderate = async (s: any, hidden: boolean, why = "") => {
    try {
      await api(`/admin/services/${s.id}/moderation`, { method: "POST", body: { hidden, reason: why } });
      await queryClient.invalidateQueries({ queryKey: ["admin-services"] });
      queryClient.invalidateQueries({ queryKey: ["admin-summary"] });
      toast(hidden ? "Service hidden from marketplace" : "Service restored", "success");
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const feature = async (s: any, on: boolean) => {
    try {
      await api(`/admin/services/${s.id}/feature`, { method: "POST", body: { featured: on } });
      await queryClient.invalidateQueries({ queryKey: ["admin-settings"] });
      toast(on ? "Added to Popular services" : "Removed from Popular services", "success");
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.pad}>
          <Txt variant="title">Catalog</Txt>
        </View>
        <ChipRow>
          <Chip testID="catalog-tab-categories" label="Categories" selected={tab === "categories"} onPress={() => setTab("categories")} />
          <Chip testID="catalog-tab-services" label="Service moderation" selected={tab === "services"} onPress={() => setTab("services")} />
        </ChipRow>
        {tab === "services" && (
          <ChipRow>
            {SVC_FILTERS.map((f) => (
              <Chip key={f || "all"} testID={`catalog-svc-filter-${f || "all"}`} label={f ? f.charAt(0).toUpperCase() + f.slice(1) : "All"} selected={svcFilter === f} onPress={() => setSvcFilter(f)} />
            ))}
          </ChipRow>
        )}
      </View>

      {tab === "categories" ? (
        cats.isLoading ? (
          <LoadingView />
        ) : cats.isError ? (
          <ErrorView onRetry={() => cats.refetch()} />
        ) : (
          <FlatList
            testID="admin-categories-list"
            data={cats.data}
            keyExtractor={(c) => c.id}
            contentContainerStyle={[styles.list, { paddingBottom: bottomChrome + spacing.xl }]}
            ListHeaderComponent={
              <Button testID="catalog-add-category-button" title="Add category" icon="add" small onPress={() => setEditCat({ name: "", description: "", icon: "sparkles-outline", active: true, order: 100 })} />
            }
            renderItem={({ item: c }) => (
              <Card testID={`admin-category-${c.slug}`} style={styles.row}>
                <Ionicons name={(c.icon || "sparkles-outline") as any} size={22} color={colors.brandPrimary} />
                <View style={{ flex: 1 }}>
                  <Txt variant="h3">{c.name}</Txt>
                  <Txt variant="caption" numberOfLines={1}>
                    {c.description || "No description"}
                  </Txt>
                </View>
                <StatusBadge status={c.active ? "active" : "inactive"} />
                <Button testID={`admin-category-edit-${c.slug}`} title="Edit" small variant="ghost" onPress={() => setEditCat({ ...c })} />
              </Card>
            )}
          />
        )
      ) : svcs.isLoading ? (
        <LoadingView />
      ) : svcs.isError ? (
        <ErrorView onRetry={() => svcs.refetch()} />
      ) : (
        <FlatList
          testID="admin-services-list"
          data={svcs.data}
          keyExtractor={(s) => s.id}
          contentContainerStyle={[styles.list, { paddingBottom: bottomChrome + spacing.xl }]}
          ListEmptyComponent={<EmptyState testID="admin-services-empty" icon="sparkles-outline" title="No services" message="Services created by experts will appear here." />}
          renderItem={({ item: s }) => (
            <Card testID={`admin-service-${s.id}`}>
              <View style={styles.between}>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <StatusBadge status={s.status} />
                  {s.hidden && <Badge label="Hidden" tone="error" />}
                  {featured.includes(s.id) && <Badge label="Popular" tone="gold" />}
                </View>
                <Txt variant="h3" color={colors.brandPrimary}>
                  {priceLabel(s)}
                </Txt>
              </View>
              <Txt variant="h3">{s.title}</Txt>
              <Txt variant="caption">
                {serviceTypeInfo(s.service_type).short} · {s.category_name} · by {s.expert_name}
              </Txt>
              <View style={styles.actions}>
                {s.hidden ? (
                  <Button testID={`admin-service-unhide-${s.id}`} title="Restore" small variant="success" onPress={() => moderate(s, false)} />
                ) : (
                  <Button testID={`admin-service-hide-${s.id}`} title="Hide" small variant="danger" onPress={() => (setReason(""), setHideSvc(s))} />
                )}
                {s.status === "published" && !s.hidden && (
                  <Button
                    testID={`admin-service-feature-${s.id}`}
                    title={featured.includes(s.id) ? "Unfeature" : "Feature as popular"}
                    small
                    variant="ghost"
                    onPress={() => feature(s, !featured.includes(s.id))}
                  />
                )}
              </View>
            </Card>
          )}
        />
      )}

      <Sheet visible={!!editCat} onClose={() => setEditCat(null)} title={editCat?.id ? "Edit category" : "New category"} testID="category-edit-sheet">
        {editCat && (
          <>
            <Field testID="category-name-input" label="Name" value={editCat.name} onChangeText={(v) => setEditCat({ ...editCat, name: v })} />
            <Field testID="category-description-input" label="Description" value={editCat.description} onChangeText={(v) => setEditCat({ ...editCat, description: v })} />
            <ToggleRow testID="category-active-toggle" label="Active" caption="Inactive categories and their services are hidden" value={!!editCat.active} onChange={(v) => setEditCat({ ...editCat, active: v })} />
            <Button testID="category-save-button" title="Save category" onPress={saveCat} loading={busy} />
          </>
        )}
      </Sheet>
      <Sheet visible={!!hideSvc} onClose={() => setHideSvc(null)} title="Hide service" testID="hide-service-sheet">
        <Field testID="hide-service-reason-input" label="Reason (shared with expert)" value={reason} onChangeText={setReason} maxLength={300} />
        <Button
          testID="hide-service-confirm-button"
          title="Hide from marketplace"
          variant="danger"
          onPress={() => {
            const s = hideSvc;
            setHideSvc(null);
            moderate(s, true, reason.trim());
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
  list: { padding: spacing.lg, gap: spacing.md, maxWidth: 900, width: "100%", alignSelf: "center" },
  row: { flexDirection: "row", alignItems: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  actions: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
});
