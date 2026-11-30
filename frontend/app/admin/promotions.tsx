import React, { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { CAMP_STATUS } from "@/src/components/ops";
import { Badge, Button, Card, Chip, ChipRow, ChipWrap, Field, LoadingView, ScreenHeader, Sheet, ToggleRow, Txt } from "@/src/components/ui";

const PLACEMENTS = [
  { v: "category_sponsored", l: "Category sponsored row" },
  { v: "category_top", l: "Category top positions" },
  { v: "home_sponsored", l: "Home Sponsored Experts" },
];
const FILTERS = ["", "pending_payment", "scheduled", "active", "completed", "cancelled", "refunded"];

export default function Promotions() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const prods = useQuery({ queryKey: ["admin-promo-products"], queryFn: () => api<any[]>("/admin/promo-products") });
  const camps = useQuery({ queryKey: ["admin-campaigns", status, q], queryFn: () => api<any[]>(`/admin/campaigns?status=${status}&q=${encodeURIComponent(q)}`) });
  const cats = useQuery({ queryKey: ["admin-categories"], queryFn: () => api<any[]>("/admin/categories") });
  const [edit, setEdit] = useState<any>(null);
  const [cancel, setCancel] = useState<any>(null);

  const save = async () => {
    try {
      const body = { ...edit, price: Math.round(+edit.price * 100), tax_percent: +edit.tax_percent, duration_days: +edit.duration_days, inventory: +edit.inventory,
        position_start: +edit.position_start, min_profile_items: +edit.min_profile_items };
      delete body.id; delete body.quote; delete body.placement_label; delete body.created_at; delete body.updated_at;
      await api(edit.id ? `/admin/promo-products/${edit.id}` : "/admin/promo-products", { method: edit.id ? "PUT" : "POST", body });
      setEdit(null);
      prods.refetch();
      toast("Saved · existing purchases keep their original terms", "success");
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const doCancel = async () => {
    try {
      await api(`/admin/campaigns/${cancel.id}/cancel`, { method: "POST", body: { reason: cancel.reason, refund_amount: Math.round(+(cancel.refund || 0) * 100) } });
      setCancel(null);
      camps.refetch();
      toast("Campaign updated", "success");
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const n = (k: string, label: string) => <Field testID={`promo-field-${k}`} label={label} keyboardType="decimal-pad" value={String(edit[k])} onChangeText={(v) => setEdit({ ...edit, [k]: v.replace(/[^\d.]/g, "") })} />;

  return (
    <View style={styles.root}>
      <ScreenHeader title="Promotions" subtitle="Visibility products & campaigns" right={<Button testID="promo-new" title="New" small icon="add" onPress={() => setEdit({ name: "", description: "", kind: "boost", price: "99", tax_percent: "18", duration_days: "7", placement: "category_sponsored", eligible_categories: [], inventory: "10", position_start: "1", require_verified: false, min_profile_items: "4", refund_terms: "Refundable in full if cancelled before the campaign starts. No refund once a campaign is active.", active: true })} />} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]} refreshControl={<RefreshControl refreshing={camps.isRefetching} onRefresh={() => void (camps.refetch(), prods.refetch())} tintColor={colors.link} />}>
        <Txt variant="caption">Paid placements always show a “Sponsored” label (not configurable). They never bypass expert approval or suspension and never change organic ranking.</Txt>
        {prods.isLoading ? <LoadingView /> : (prods.data ?? []).map((p) => (
          <Card key={p.id} testID={`admin-promo-${p.id}`}>
            <View style={styles.between}>
              <Txt variant="h3">{p.name}</Txt>
              <Badge label={p.active ? "Active" : "Inactive"} tone={p.active ? "success" : "neutral"} />
            </View>
            <Txt variant="caption">{p.kind === "top" ? "Top placement" : "Boost"} · {formatPaise(p.price)} + {p.tax_percent}% GST · {p.duration_days} days · {p.placement_label}</Txt>
            <Txt variant="caption">Inventory {p.inventory}{p.kind === "top" ? ` positions from #${p.position_start}` : " simultaneous"} · Categories: {p.eligible_categories.length ? p.eligible_categories.length : "all"} · {p.require_verified ? "Verified only · " : ""}Profile ≥ {p.min_profile_items}/6</Txt>
            <Button testID={`admin-promo-edit-${p.id}`} title="Edit" small variant="ghost" onPress={() => setEdit({ ...p, price: String(p.price / 100) })} />
          </Card>
        ))}

        <Txt variant="h2">Campaigns</Txt>
        <Field testID="campaign-search" placeholder="Search expert, campaign or payment ref" value={q} onChangeText={setQ} />
        <ChipRow>{FILTERS.map((s) => <Chip key={s || "all"} testID={`campaign-filter-${s || "all"}`} label={s ? CAMP_STATUS[s].label : "All"} selected={status === s} onPress={() => setStatus(s)} />)}</ChipRow>
        {(camps.data ?? []).map((c) => (
          <Card key={c.id} testID={`admin-campaign-${c.id}`}>
            <View style={styles.between}>
              <Txt variant="h3" style={{ flex: 1 }}>{c.expert_name} · {c.product.name}</Txt>
              <Badge label={CAMP_STATUS[c.status]?.label ?? c.status} tone={CAMP_STATUS[c.status]?.tone ?? "neutral"} />
            </View>
            <Txt variant="caption">{c.id} · {c.category_name} · {c.payment_ref} · {formatPaise(c.amount_paid)}{c.position ? ` · Position ${c.position}` : ""}</Txt>
            {c.starts_at && <Txt variant="caption">{formatIST(c.starts_at)} → {formatIST(c.ends_at)} · {c.impressions} impressions · {c.clicks} taps</Txt>}
            {["pending_payment", "scheduled", "active"].includes(c.status) && (
              <Button testID={`admin-campaign-cancel-${c.id}`} title="Cancel / refund" small variant="danger" onPress={() => setCancel({ id: c.id, reason: "", refund: "", paid: c.state === "booked", max: c.amount_paid })} />
            )}
          </Card>
        ))}
      </ScrollView>

      <Sheet visible={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Edit product" : "New product"} testID="promo-edit-sheet">
        {edit && (
          <ScrollView style={{ maxHeight: 520 }} contentContainerStyle={{ gap: spacing.md }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
            <Field testID="promo-field-name" label="Name" value={edit.name} onChangeText={(v) => setEdit({ ...edit, name: v })} />
            <Field testID="promo-field-description" label="Description" value={edit.description} onChangeText={(v) => setEdit({ ...edit, description: v })} />
            <ChipWrap>{["boost", "top"].map((k) => <Chip key={k} testID={`promo-kind-${k}`} label={k === "top" ? "Top placement" : "Profile boost"} selected={edit.kind === k} onPress={() => setEdit({ ...edit, kind: k, placement: k === "top" ? "category_top" : "category_sponsored" })} />)}</ChipWrap>
            <ChipWrap>{PLACEMENTS.filter((p) => (edit.kind === "top") === (p.v === "category_top")).map((p) => <Chip key={p.v} testID={`promo-placement-${p.v}`} label={p.l} selected={edit.placement === p.v} onPress={() => setEdit({ ...edit, placement: p.v })} />)}</ChipWrap>
            {n("price", "Price (₹, before GST)")}
            {n("tax_percent", "GST %")}
            {n("duration_days", "Duration (days)")}
            {n("inventory", edit.kind === "top" ? "Number of positions" : "Max simultaneous campaigns")}
            {edit.kind === "top" && n("position_start", "First position number")}
            {n("min_profile_items", "Minimum profile items (0–6)")}
            <Txt variant="label">Eligible categories (none selected = all)</Txt>
            <ChipWrap>{(cats.data ?? []).map((c) => <Chip key={c.id} testID={`promo-cat-${c.id}`} label={c.name} selected={edit.eligible_categories.includes(c.id)}
              onPress={() => setEdit({ ...edit, eligible_categories: edit.eligible_categories.includes(c.id) ? edit.eligible_categories.filter((x: string) => x !== c.id) : [...edit.eligible_categories, c.id] })} />)}</ChipWrap>
            <ToggleRow testID="promo-require-verified" label="Require completed verification" value={edit.require_verified} onChange={(v) => setEdit({ ...edit, require_verified: v })} />
            <Field testID="promo-field-terms" label="Refund & cancellation terms" multiline value={edit.refund_terms} onChangeText={(v) => setEdit({ ...edit, refund_terms: v })} />
            <ToggleRow testID="promo-active" label="Available for purchase" value={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} />
            <Button testID="promo-save" title="Save product" disabled={!edit.name || !+edit.price} onPress={save} />
          </ScrollView>
        )}
      </Sheet>
      <Sheet visible={!!cancel} onClose={() => setCancel(null)} title="Cancel campaign" testID="campaign-cancel-sheet">
        {cancel && (
          <>
            <Field testID="campaign-cancel-reason" label="Reason (shown to expert)" value={cancel.reason} onChangeText={(v) => setCancel({ ...cancel, reason: v })} />
            {cancel.paid && <Field testID="campaign-refund-amount" label={`Refund to original payment (₹, max ${formatPaise(cancel.max)}; 0 = none)`} keyboardType="decimal-pad" value={cancel.refund} onChangeText={(v) => setCancel({ ...cancel, refund: v.replace(/[^\d.]/g, "") })} />}
            <Button testID="campaign-cancel-confirm" title="Confirm" variant="danger" disabled={cancel.reason.length < 5} onPress={doCancel} />
          </>
        )}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
});
