import React, { useState } from "react";
import { Platform, Pressable, RefreshControl, Share, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { API_URL, api, getToken } from "@/src/api";
import { formatIST, formatPaise } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { PO_STATUS } from "@/src/components/ops";
import { Badge, Button, Card, Chip, ChipRow, Field, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

const FILTERS = ["", "requested", "under_review", "on_hold", "approved", "processing", "paid", "rejected", "failed"];

export default function AdminPayouts() {
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [cfg, setCfg] = useState<any>(null);
  const qs = `status=${status}&q=${encodeURIComponent(q)}&date_from=${from.length === 10 ? from : ""}&date_to=${to.length === 10 ? to : ""}`;
  const list = useQuery({ queryKey: ["admin-payouts", qs], queryFn: () => api(`/admin/payouts?${qs}`) });
  const d = list.data;

  const exportCsv = async () => {
    try {
      const r = await fetch(`${API_URL}/admin/payouts/export?${qs}`, { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!r.ok) throw new Error("Export failed");
      const csv = await r.text();
      if (Platform.OS === "web") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
        a.download = `saarthi-payouts-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
      } else {
        await Share.share({ message: csv, title: "Saarthi payouts" });
      }
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const saveCfg = async () => {
    try {
      await api("/admin/payout-settings", { method: "PUT", body: { min_payout: Math.round(+cfg.min * 100), hold_days: +cfg.hold, schedule_note: cfg.note } });
      setCfg(null);
      list.refetch();
      toast("Payout rules saved", "success");
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Payout management" subtitle="Weekly manual settlement queue" />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
        refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} tintColor={colors.link} />}>
        <Txt variant="caption">Transfers are made manually outside Saarthi; record the bank/UPI reference here. No automated bank transfers exist.</Txt>
        <Field testID="payout-search" placeholder="Search payout ref, expert or transfer ref" value={q} onChangeText={setQ} />
        <View style={styles.row}>
          <View style={{ flex: 1 }}><Field testID="payout-from" label="From (IST date)" placeholder="YYYY-MM-DD" value={from} onChangeText={setFrom} /></View>
          <View style={{ flex: 1 }}><Field testID="payout-to" label="To (IST date)" placeholder="YYYY-MM-DD" value={to} onChangeText={setTo} /></View>
        </View>
        <ChipRow>{FILTERS.map((s) => <Chip key={s || "all"} testID={`payout-filter-${s || "all"}`} label={s ? PO_STATUS[s].label : "All"} selected={status === s} onPress={() => setStatus(s)} />)}</ChipRow>
        <View style={styles.row}>
          <Button testID="payout-export" title="Export CSV" small variant="ghost" icon="download-outline" style={{ flex: 1 }} onPress={exportCsv} />
          <Button testID="payout-rules" title="Payout rules" small variant="ghost" icon="options-outline" style={{ flex: 1 }}
            onPress={() => d && setCfg({ min: String(d.settings.min_payout / 100), hold: String(d.settings.hold_days), note: d.settings.schedule_note })} />
        </View>
        {cfg && (
          <Card testID="payout-rules-form">
            <Field testID="payout-rule-min" label="Minimum payout (₹)" keyboardType="decimal-pad" value={cfg.min} onChangeText={(v) => setCfg({ ...cfg, min: v })} />
            <Field testID="payout-rule-hold" label="Hold period after completion (days)" keyboardType="number-pad" value={cfg.hold} onChangeText={(v) => setCfg({ ...cfg, hold: v.replace(/\D/g, "") })} />
            <Field testID="payout-rule-note" label="Schedule note shown to experts" value={cfg.note} onChangeText={(v) => setCfg({ ...cfg, note: v })} />
            <Button testID="payout-rule-save" title="Save rules" small onPress={saveCfg} />
          </Card>
        )}
        {!d ? <LoadingView /> : (
          <>
            <Txt variant="caption" testID="payout-totals">{Object.entries(d.totals).map(([k, v]: any) => `${PO_STATUS[k]?.label ?? k}: ${formatPaise(v)}`).join(" · ") || "No payouts in this view"}</Txt>
            {d.items.map((p: any) => (
              <Pressable key={p.id} testID={`admin-payout-${p.id}`} onPress={() => router.push(`/admin/payout/${p.id}`)}>
                <Card>
                  <View style={styles.between}>
                    <Txt variant="h3" style={{ flex: 1 }}>{p.ref} · {formatPaise(p.amount)}</Txt>
                    <Badge label={PO_STATUS[p.status]?.label ?? p.status} tone={PO_STATUS[p.status]?.tone ?? "neutral"} />
                  </View>
                  <Txt variant="caption">{p.expert_name} · {p.expert_email} · requested {formatIST(p.created_at)} · {p.account_masked}</Txt>
                </Card>
              </Pressable>
            ))}
          </>
        )}
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
  row: { flexDirection: "row", gap: spacing.sm },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
});
