import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise, newRequestId, PAYMENT_STATUS } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { Badge, Button, Card, LoadingView, ScreenHeader, Sheet, Txt } from "@/src/components/ui";

function remaining(exp: string, now: number) {
  const s = Math.max(0, Math.floor((new Date(exp).getTime() - now) / 1000));
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ${s % 60}s`;
}

function Monetization() {
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const m = useQuery({ queryKey: ["monetization"], queryFn: () => api("/expert/monetization") });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<any[]>("/plans") });
  const [sel, setSel] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const d = m.data;
  const blocking = d?.subscriptions?.find((s: any) => s.status !== "expired");

  const buy = async () => {
    setBusy(true);
    try {
      const o = await api("/expert/plans/order", { method: "POST", body: { plan_id: sel.id, client_request_id: newRequestId() } });
      setSel(null);
      router.push({ pathname: "/checkout/[id]", params: { id: o.id, url: o.checkout_url } });
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Monetization" subtitle="Commission & Zero Commission plans" />
      {m.isLoading ? <LoadingView /> : (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card testID="monetization-current">
            <Txt variant="h3">Current plan</Txt>
            {d.current ? (
              <>
                <Badge label={`Zero Commission · ${d.current.plan.name}`} tone="success" />
                <Txt variant="body">Activated {formatIST(d.current.activated_at)}</Txt>
                <Txt variant="body">Expires {formatIST(d.current.expires_at)}</Txt>
                <Txt variant="h3" color={colors.link} testID="monetization-remaining">{remaining(d.current.expires_at, now)} remaining</Txt>
                <Txt variant="caption">0% platform commission on: {d.current.plan.eligible_types.join(", ")} (for transactions that start before expiry).</Txt>
              </>
            ) : (
              <Txt variant="body" testID="monetization-free">Free plan · standard platform commission {d.standard_commission_percent}% on {d.commission_types.join(", ")}.</Txt>
            )}
            <Txt variant="caption">Commission is separate from payment-processing fees and taxes, which are not waived by Zero Commission plans.</Txt>
          </Card>

          <Txt variant="h2">Zero Commission plans</Txt>
          {(plans.data ?? []).length === 0 && <Txt variant="caption">No plans available yet.</Txt>}
          {(plans.data ?? []).map((p) => (
            <Card key={p.id} testID={`plan-${p.id}`}>
              <View style={styles.between}>
                <Txt variant="h3">{p.name}</Txt>
                <Txt variant="h3" color={colors.link}>{formatPaise(p.quote.total_payable)}</Txt>
              </View>
              <Txt variant="caption">{p.hours} hours ({p.hours / 24} {p.hours === 24 ? "day" : "days"}) · {formatPaise(p.price)} + GST {p.tax_percent}%</Txt>
              {!!p.description && <Txt variant="body">{p.description}</Txt>}
              <Txt variant="caption">Benefit: 0% platform commission on {p.eligible_types.join(", ")} · Eligibility: {p.eligibility}</Txt>
              <Txt variant="caption">Activates when payment is verified; expires exactly {p.hours} hours later. Plans don't stack.</Txt>
              <Button testID={`plan-buy-${p.id}`} title="Buy plan" small disabled={!!blocking} onPress={() => setSel(p)} />
            </Card>
          ))}
          {blocking && <Txt variant="caption">You can buy another plan after your current plan expires.</Txt>}

          <Txt variant="h2">Purchase history</Txt>
          {d.payments.map((p: any) => (
            <Card key={p.id}>
              <Txt variant="h3">{p.pack_name}</Txt>
              <Txt variant="caption">{p.ref} · {formatIST(p.created_at)} · {PAYMENT_STATUS[p.status] ?? p.status} · {formatPaise(p.quote.total_payable)}</Txt>
            </Card>
          ))}
          {d.subscriptions.map((s: any) => (
            <Txt key={s.id} variant="caption">{s.id}: {s.plan.name} · {s.status} · {formatIST(s.activated_at)} → {formatIST(s.expires_at)}</Txt>
          ))}

          <Txt variant="h2">Recent earnings</Txt>
          {d.earnings.slice(0, 20).map((e: any) => (
            <Card key={e.id}>
              <Txt variant="h3">{e.service_title}</Txt>
              <Txt variant="caption">{e.booking_ref} · {formatIST(e.created_at)} · {e.source ?? "booking"}</Txt>
              <Txt variant="caption">Gross {formatPaise(e.gross)} · Commission {e.commission?.rate ?? 0}% ({formatPaise(e.commission?.amount ?? 0)}) · Preliminary net {formatPaise(e.net)} · Not paid out</Txt>
            </Card>
          ))}
        </ScrollView>
      )}
      <Sheet visible={!!sel} onClose={() => setSel(null)} title={sel?.name ?? ""} testID="plan-confirm-sheet">
        {sel && <Txt variant="body">Pay {formatPaise(sel.quote.total_payable)} (incl. GST {formatPaise(sel.quote.tax)}). Your plan activates only after Razorpay confirms payment and lasts exactly {sel.hours} hours.</Txt>}
        <Button testID="plan-confirm-pay" title="Proceed to pay" loading={busy} onPress={buy} />
      </Sheet>
    </View>
  );
}

export default function Page() {
  return <Guard roles={["expert"]}><Monetization /></Guard>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 720, width: "100%", alignSelf: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
});
