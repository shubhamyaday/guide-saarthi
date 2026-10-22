import React, { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Badge, Button, Card, Chip, ChipWrap, Field, LoadingView, ScreenHeader, Sheet, ToggleRow, Txt } from "@/src/components/ui";

const TYPES = ["voice", "chat", "booking"];

export default function Commerce() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["admin-commerce"], queryFn: () => api("/admin/commerce") });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<any[]>("/plans") });
  const [f, setF] = useState<any>(null);
  const [plan, setPlan] = useState<any>(null);
  useEffect(() => {
    if (q.data && !f) setF(Object.fromEntries(Object.entries(q.data.settings).map(([k, v]) => [k, Array.isArray(v) ? v : String(v)])));
  }, [q.data, f]);
  const set = (p: any) => setF((x: any) => ({ ...x, ...p }));
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  const save = async () => {
    try {
      await api("/admin/commerce", { method: "PUT", body: { ...f, standard_commission_percent: +f.standard_commission_percent, min_start_minutes: +f.min_start_minutes,
        billing_increment_seconds: +f.billing_increment_seconds, ring_timeout_seconds: +f.ring_timeout_seconds, low_balance_warn_seconds: +f.low_balance_warn_seconds,
        disconnect_grace_seconds: +f.disconnect_grace_seconds } });
      toast("Saved — applies to new transactions only", "success");
      q.refetch();
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const savePlan = async () => {
    try {
      const body = { name: plan.name, description: plan.description, hours: +plan.hours, price: Math.round(+plan.price * 100), tax_percent: +plan.tax_percent,
        eligible_types: plan.eligible_types, eligibility: plan.eligibility || "All approved experts", active: plan.active };
      await api(plan.id ? `/admin/plans/${plan.id}` : "/admin/plans", { method: plan.id ? "PUT" : "POST", body });
      setPlan(null);
      plans.refetch();
      toast("Plan saved", "success");
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const num = (k: string, label: string) => <Field testID={`commerce-${k}`} label={label} keyboardType="number-pad" value={f[k]} onChangeText={(v) => set({ [k]: v.replace(/\D/g, "") })} />;
  return (
    <View style={styles.root}>
      <ScreenHeader title="Commission & sessions" subtitle={q.data ? `Agora: ${q.data.agora_configured ? "configured" : "NOT configured"}` : undefined} />
      {!f ? <LoadingView /> : (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card>
            <Txt variant="h3">Platform commission</Txt>
            {num("standard_commission_percent", "Standard commission (%) for Free experts")}
            <Txt variant="label">Commissionable transaction types</Txt>
            <ChipWrap>{TYPES.map((t) => <Chip key={t} testID={`commerce-type-${t}`} label={t} selected={f.commission_types.includes(t)} onPress={() => set({ commission_types: toggle(f.commission_types, t) })} />)}</ChipWrap>
          </Card>
          <Card>
            <Txt variant="h3">Call & chat billing</Txt>
            {num("min_start_minutes", "Minimum starting balance (minutes of rate)")}
            <Txt variant="label">Billing increment</Txt>
            <ChipWrap>{["1", "15", "30", "60"].map((v) => <Chip key={v} testID={`commerce-inc-${v}`} label={`${v}s`} selected={f.billing_increment_seconds === v} onPress={() => set({ billing_increment_seconds: v })} />)}</ChipWrap>
            <Txt variant="label">Partial increment rounding</Txt>
            <ChipWrap>{["up", "down", "nearest"].map((v) => <Chip key={v} testID={`commerce-round-${v}`} label={v} selected={f.rounding === v} onPress={() => set({ rounding: v })} />)}</ChipWrap>
            {num("ring_timeout_seconds", "Ring timeout (seconds)")}
            {num("low_balance_warn_seconds", "Low-balance warning (seconds before end)")}
            {num("disconnect_grace_seconds", "Disconnect grace (seconds)")}
            <Button testID="commerce-save" title="Save settings" onPress={save} />
          </Card>
          <View style={styles.between}>
            <Txt variant="h2">Zero Commission plans</Txt>
            <Button testID="plan-new" title="New" small icon="add" onPress={() => setPlan({ name: "", description: "", hours: "24", price: "", tax_percent: "18", eligible_types: [...TYPES], eligibility: "", active: true })} />
          </View>
          {(plans.data ?? []).map((p) => (
            <Card key={p.id} testID={`admin-plan-${p.id}`}>
              <View style={styles.between}>
                <Txt variant="h3">{p.name}</Txt>
                <Badge label={p.active ? "Active" : "Inactive"} tone={p.active ? "success" : "neutral"} />
              </View>
              <Txt variant="caption">{p.hours}h · {formatPaise(p.price)} + {p.tax_percent}% GST · {p.eligible_types.join(", ")}</Txt>
              <Button testID={`admin-plan-edit-${p.id}`} title="Edit" small variant="ghost" onPress={() => setPlan({ ...p, hours: String(p.hours), price: String(p.price / 100), tax_percent: String(p.tax_percent) })} />
            </Card>
          ))}
          <Txt variant="h2">Subscriptions</Txt>
          {q.data.subscriptions.map((s: any) => (
            <Txt key={s.id} variant="caption">{s.id} · {s.plan.name} · expert {s.expert_id.slice(0, 8)} · {formatIST(s.activated_at)} → {formatIST(s.expires_at)}</Txt>
          ))}
          <Txt variant="h2">Plan payments</Txt>
          {q.data.plan_payments.map((p: any) => (
            <Txt key={p.id} variant="caption">{p.ref} · {p.user_email} · {p.status} · {formatPaise(p.quote.total_payable)} · {formatIST(p.created_at)}</Txt>
          ))}
        </KeyboardAwareScrollView>
      )}
      <Sheet visible={!!plan} onClose={() => setPlan(null)} title={plan?.id ? "Edit plan" : "New plan"} testID="plan-sheet">
        {plan && (
          <>
            <Field testID="plan-name" label="Name" value={plan.name} onChangeText={(v) => setPlan({ ...plan, name: v })} />
            <Field testID="plan-description" label="Description" value={plan.description} onChangeText={(v) => setPlan({ ...plan, description: v })} />
            <ChipWrap>{["24", "72", "120", "168"].map((h) => <Chip key={h} testID={`plan-hours-${h}`} label={`${h}h`} selected={plan.hours === h} onPress={() => setPlan({ ...plan, hours: h })} />)}</ChipWrap>
            <Field testID="plan-price" label="Price (₹, before GST)" keyboardType="decimal-pad" value={plan.price} onChangeText={(v) => setPlan({ ...plan, price: v.replace(/[^\d.]/g, "") })} />
            <ChipWrap>{TYPES.map((t) => <Chip key={t} testID={`plan-type-${t}`} label={t} selected={plan.eligible_types.includes(t)} onPress={() => setPlan({ ...plan, eligible_types: toggle(plan.eligible_types, t) })} />)}</ChipWrap>
            <ToggleRow testID="plan-active" label="Active" value={plan.active} onChange={(v) => setPlan({ ...plan, active: v })} />
            <Button testID="plan-save" title="Save plan" disabled={!plan.name || !+plan.price} onPress={savePlan} />
          </>
        )}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 720, width: "100%", alignSelf: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
});
