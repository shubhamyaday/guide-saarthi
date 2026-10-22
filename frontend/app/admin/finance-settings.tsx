import React, { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Button, Card, Chip, ChipWrap, Field, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

export default function FinanceSettings() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["finance-settings"], queryFn: () => api("/admin/finance/settings") });
  const [f, setF] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.data && !f) setF({ ...q.data, platform_fee_value: String(q.data.platform_fee_type === "fixed" ? q.data.platform_fee_value / 100 : q.data.platform_fee_value), tax_percent: String(q.data.tax_percent), promo_max_usage_percent: String(q.data.promo_max_usage_percent), promo_refund_expiry_days: String(q.data.promo_refund_expiry_days) });
  }, [q.data, f]);
  const set = (p: any) => setF((x: any) => ({ ...x, ...p }));

  const save = async () => {
    setBusy(true);
    try {
      await api("/admin/finance/settings", {
        method: "PUT",
        body: {
          platform_fee_type: f.platform_fee_type,
          platform_fee_value: f.platform_fee_type === "fixed" ? Math.round(Number(f.platform_fee_value || 0) * 100) : Number(f.platform_fee_value || 0),
          tax_percent: Number(f.tax_percent || 0), tax_on: f.tax_on, tax_label: f.tax_label || "GST",
          promo_max_usage_percent: Number(f.promo_max_usage_percent || 0), promo_refund_expiry_days: Number(f.promo_refund_expiry_days || 30),
          cancellation_policy: f.cancellation_policy,
        },
      });
      toast("Settings saved (logged in audit)", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const num = (key: string, label: string) => (
    <Field testID={`fin-${key}-input`} label={label} keyboardType="decimal-pad" value={f[key]} onChangeText={(v) => set({ [key]: v.replace(/[^\d.]/g, "") })} />
  );
  return (
    <View style={styles.root}>
      <ScreenHeader title="Fees, tax & policies" subtitle="Default for packs; past transactions are unchanged" />
      {!f ? (
        <LoadingView />
      ) : (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card>
            <Txt variant="h3">Platform fee on top-ups</Txt>
            <ChipWrap>
              {[["none", "No fee"], ["fixed", "Fixed ₹"], ["percent", "% of amount"]].map(([v, l]) => (
                <Chip key={v} testID={`fin-fee-${v}`} label={l} selected={f.platform_fee_type === v} onPress={() => set({ platform_fee_type: v })} />
              ))}
            </ChipWrap>
            {f.platform_fee_type !== "none" && num("platform_fee_value", f.platform_fee_type === "fixed" ? "Fee (₹)" : "Fee (%)")}
          </Card>
          <Card>
            <Txt variant="h3">Tax</Txt>
            <Field testID="fin-tax-label-input" label="Tax label" value={f.tax_label} onChangeText={(v) => set({ tax_label: v })} maxLength={20} />
            {num("tax_percent", "Tax rate (%)")}
            <ChipWrap>
              {[["fee", "Tax on platform fee"], ["total", "Tax on amount + fee"]].map(([v, l]) => (
                <Chip key={v} testID={`fin-tax-on-${v}`} label={l} selected={f.tax_on === v} onPress={() => set({ tax_on: v })} />
              ))}
            </ChipWrap>
          </Card>
          <Card>
            <Txt variant="h3">Cashback rules</Txt>
            {num("promo_max_usage_percent", "Max % of a booking payable with cashback")}
            {num("promo_refund_expiry_days", "Expiry for refunded cashback (days)")}
          </Card>
          <Card>
            <Field testID="fin-cancellation-input" label="Cancellation & refund policy (shown at booking)" multiline value={f.cancellation_policy} onChangeText={(v) => set({ cancellation_policy: v })} maxLength={1500} />
          </Card>
          <Button testID="fin-save-button" title="Save settings" loading={busy} onPress={save} />
        </KeyboardAwareScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 720, width: "100%", alignSelf: "center" },
});
