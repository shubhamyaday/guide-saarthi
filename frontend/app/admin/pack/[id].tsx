import React, { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Button, Card, Chip, ChipWrap, Field, LoadingView, ScreenHeader, ToggleRow, Txt } from "@/src/components/ui";

// IST "DD/MM/YYYY HH:MM" <-> UTC ISO
function istToIso(v: string): string | null | undefined {
  if (!v.trim()) return null;
  const m = v.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?$/);
  if (!m) return undefined;
  const t = Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0)) - 330 * 60000;
  return new Date(t).toISOString();
}
function isoToIst(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 330 * 60000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
const rupees = (p?: number | null) => (p === null || p === undefined ? "" : String(p / 100));
const toPaise = (v: string) => Math.round(Number(v || 0) * 100);

const EMPTY = {
  name: "", description: "", base_amount: "", credit_amount: "", cashback_type: "none", cashback_value: "", cashback_expiry_days: "", cashback_terms: "",
  offer_type: "regular", recommended: false, starts_at: "", ends_at: "", eligibility: "all", eligible_emails: "", per_user_limit: "", total_limit: "",
  use_default_fees: true, platform_fee_type: "none", platform_fee_value: "", tax_percent: "18", tax_on: "fee", active: false,
};

export default function PackEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === "new";
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const packs = useQuery({ queryKey: ["admin-packs"], queryFn: () => api<any[]>("/admin/packs"), enabled: !isNew });
  const [f, setF] = useState<any>(isNew ? EMPTY : null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const p = packs.data?.find((x) => x.id === id);
    if (p && !f)
      setF({
        ...p, base_amount: rupees(p.base_amount), credit_amount: rupees(p.credit_amount),
        cashback_value: p.cashback_type === "fixed" ? rupees(p.cashback_value) : String(p.cashback_value || ""),
        cashback_expiry_days: p.cashback_expiry_days ? String(p.cashback_expiry_days) : "", starts_at: isoToIst(p.starts_at), ends_at: isoToIst(p.ends_at),
        eligible_emails: (p.eligible_emails ?? []).join(", "), per_user_limit: p.per_user_limit ? String(p.per_user_limit) : "",
        total_limit: p.total_limit ? String(p.total_limit) : "",
        platform_fee_value: p.platform_fee_type === "fixed" ? rupees(p.platform_fee_value) : String(p.platform_fee_value || ""), tax_percent: String(p.tax_percent ?? 0),
      });
  }, [packs.data, id, f]);

  const set = (patch: any) => setF((x: any) => ({ ...x, ...patch }));

  const save = async () => {
    const starts = istToIso(f.starts_at), ends = istToIso(f.ends_at);
    if (starts === undefined || ends === undefined) return toast("Dates must be DD/MM/YYYY HH:MM (IST)", "error");
    if (!f.name.trim() || toPaise(f.base_amount) <= 0) return toast("Enter a name and payment amount", "error");
    const body = {
      name: f.name.trim(), description: f.description.trim(), base_amount: toPaise(f.base_amount), credit_amount: toPaise(f.credit_amount),
      cashback_type: f.cashback_type, cashback_value: f.cashback_type === "fixed" ? toPaise(f.cashback_value) : Number(f.cashback_value || 0),
      cashback_expiry_days: f.cashback_expiry_days ? Number(f.cashback_expiry_days) : null, cashback_terms: f.cashback_terms.trim(),
      offer_type: f.offer_type, recommended: f.recommended, starts_at: starts, ends_at: ends, eligibility: f.eligibility,
      eligible_emails: f.eligible_emails.split(/[\s,]+/).map((s: string) => s.trim().toLowerCase()).filter(Boolean),
      per_user_limit: f.per_user_limit ? Number(f.per_user_limit) : null, total_limit: f.total_limit ? Number(f.total_limit) : null,
      use_default_fees: f.use_default_fees, platform_fee_type: f.platform_fee_type,
      platform_fee_value: f.platform_fee_type === "fixed" ? toPaise(f.platform_fee_value) : Number(f.platform_fee_value || 0),
      tax_percent: Number(f.tax_percent || 0), tax_on: f.tax_on, active: f.active,
    };
    setBusy(true);
    try {
      await api(isNew ? "/admin/packs" : `/admin/packs/${id}`, { method: isNew ? "POST" : "PUT", body });
      await queryClient.invalidateQueries({ queryKey: ["admin-packs"] });
      toast("Pack saved", "success");
      router.back();
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const num = (key: string, label: string, hint?: string) => (
    <Field testID={`pack-${key}-input`} label={label} hint={hint} keyboardType="decimal-pad" value={String(f[key] ?? "")} onChangeText={(v) => set({ [key]: v.replace(/[^\d.]/g, "") })} />
  );
  const chips = (key: string, opts: [string, string][]) => (
    <ChipWrap>
      {opts.map(([v, l]) => <Chip key={v} testID={`pack-${key}-${v}`} label={l} selected={f[key] === v} onPress={() => set({ [key]: v })} />)}
    </ChipWrap>
  );

  return (
    <View style={styles.root}>
      <ScreenHeader title={isNew ? "New pack" : "Edit pack"} subtitle="Changes apply to future purchases only" />
      {!f ? (
        <LoadingView />
      ) : (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card>
            <Field testID="pack-name-input" label="Pack name" value={f.name} onChangeText={(v) => set({ name: v })} maxLength={60} />
            <Field testID="pack-description-input" label="Customer-facing description" multiline value={f.description} onChangeText={(v) => set({ description: v })} maxLength={400} />
            {num("base_amount", "Base payment amount (₹)")}
            {num("credit_amount", "Paid wallet credit (₹)")}
            <ToggleRow testID="pack-active-toggle" label="Active" caption="Visible to customers" value={f.active} onChange={(v) => set({ active: v })} />
            <ToggleRow testID="pack-recommended-toggle" label="Recommended" caption="Shows a Recommended label; never auto-selected" value={f.recommended} onChange={(v) => set({ recommended: v })} />
          </Card>
          <Card>
            <Txt variant="h3">Cashback</Txt>
            {chips("cashback_type", [["none", "None"], ["fixed", "Fixed ₹"], ["percent", "% of credit"]])}
            {f.cashback_type !== "none" && (
              <>
                {num("cashback_value", f.cashback_type === "fixed" ? "Cashback amount (₹)" : "Cashback percent")}
                {num("cashback_expiry_days", "Cashback expiry (days, blank = no expiry)")}
                <Field testID="pack-cashback-terms-input" label="Cashback terms shown to customers" value={f.cashback_terms} onChangeText={(v) => set({ cashback_terms: v })} maxLength={400} />
              </>
            )}
          </Card>
          <Card>
            <Txt variant="h3">Offer & eligibility</Txt>
            {chips("offer_type", [["regular", "Regular pack"], ["one_time", "One-time offer"]])}
            {chips("eligibility", [["all", "All customers"], ["new_customers", "First recharge only"], ["selected", "Selected customers"]])}
            {f.eligibility === "selected" && <Field testID="pack-emails-input" label="Eligible customer emails (comma separated)" multiline autoCapitalize="none" value={f.eligible_emails} onChangeText={(v) => set({ eligible_emails: v })} />}
            {num("per_user_limit", "Purchases per customer", f.offer_type === "one_time" ? "Blank = 1 for one-time offers" : "Blank = unlimited")}
            {num("total_limit", "Total redemptions (all customers)", "Blank = unlimited")}
            <Field testID="pack-starts-input" label="Starts (IST)" placeholder="DD/MM/YYYY HH:MM" value={f.starts_at} onChangeText={(v) => set({ starts_at: v })} />
            <Field testID="pack-ends-input" label="Ends (IST)" placeholder="DD/MM/YYYY HH:MM" value={f.ends_at} onChangeText={(v) => set({ ends_at: v })} />
          </Card>
          <Card>
            <Txt variant="h3">Fees & tax</Txt>
            <ToggleRow testID="pack-default-fees-toggle" label="Use default fee & tax settings" value={f.use_default_fees} onChange={(v) => set({ use_default_fees: v })} />
            {!f.use_default_fees && (
              <>
                {chips("platform_fee_type", [["none", "No fee"], ["fixed", "Fixed ₹"], ["percent", "% of amount"]])}
                {f.platform_fee_type !== "none" && num("platform_fee_value", f.platform_fee_type === "fixed" ? "Platform fee (₹)" : "Platform fee (%)")}
                {num("tax_percent", "Tax rate (%)")}
                {chips("tax_on", [["fee", "Tax on fee"], ["total", "Tax on amount + fee"]])}
              </>
            )}
          </Card>
          <Txt variant="caption" color={colors.muted}>Past purchases keep the price and terms recorded at the time of payment.</Txt>
          <Button testID="pack-save-button" title="Save pack" loading={busy} onPress={save} />
        </KeyboardAwareScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 720, width: "100%", alignSelf: "center" },
});
