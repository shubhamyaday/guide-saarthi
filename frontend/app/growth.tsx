import React, { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise, newRequestId } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { CAMP_STATUS } from "@/src/components/ops";
import { Badge, Button, Card, Chip, ChipWrap, LoadingView, ScreenHeader, Sheet, Txt } from "@/src/components/ui";

function Growth() {
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["expert-promotions"], queryFn: () => api("/expert/promotions") });
  const prof = useQuery({ queryKey: ["expert-profile"], queryFn: () => api("/expert/profile") });
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api<any[]>("/public/categories") });
  const [sel, setSel] = useState<any>(null);
  const [cat, setCat] = useState<string | null>(null);
  const [avail, setAvail] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const d = q.data;
  const myCats = (cats.data ?? []).filter((c) => prof.data?.categories?.includes(c.id) && (!sel?.eligible_categories?.length || sel.eligible_categories.includes(c.id)));

  const chooseCat = async (cid: string) => {
    setCat(cid);
    setAvail(null);
    try {
      setAvail(await api(`/expert/promotions/availability?product_id=${sel.id}&category_id=${cid}`));
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const buy = async () => {
    setBusy(true);
    try {
      const o = await api("/expert/promotions/order", { method: "POST", body: { product_id: sel.id, category_id: cat, client_request_id: newRequestId() } });
      setSel(null);
      router.push({ pathname: "/checkout/[id]", params: { id: o.id, url: o.checkout_url } });
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: string) => {
    try {
      await api(`/expert/promotions/${id}/cancel`, { method: "POST" });
      q.refetch();
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Growth & visibility" subtitle="Sponsored placements" />
      {!d ? <LoadingView /> : (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.link} />}>
          <Card testID="growth-disclosure">
            <Badge label={d.sponsored_label} tone="gold" icon="megaphone-outline" />
            <Txt variant="body">{d.disclosure}</Txt>
            <Txt variant="caption">Your organic listing stays free: approved experts with published services appear in normal search and category results.</Txt>
          </Card>
          <Txt variant="h2">Promotional products</Txt>
          {d.products.length === 0 && <Txt variant="caption">No promotions are available right now.</Txt>}
          {d.products.map((p: any) => (
            <Card key={p.id} testID={`promo-product-${p.id}`}>
              <View style={styles.between}>
                <Txt variant="h3">{p.name}</Txt>
                <Txt variant="h3" color={colors.link}>{formatPaise(p.quote.total_payable)}</Txt>
              </View>
              <Txt variant="caption">{formatPaise(p.price)} + GST {p.tax_percent}% · {p.duration_days} days · {p.placement_label}</Txt>
              {!!p.description && <Txt variant="body">{p.description}</Txt>}
              <Txt variant="caption">
                {p.kind === "top" ? `Positions ${p.position_start}–${p.position_start + p.inventory - 1} (one expert per position at a time)` : `Up to ${p.inventory} experts at a time per category`}
                {p.require_verified ? " · Requires completed verification" : ""} · Profile: at least {p.min_profile_items}/6 items
              </Txt>
              <Txt variant="caption">Terms: {p.refund_terms}</Txt>
              <Button testID={`promo-buy-${p.id}`} title="Choose category" small onPress={() => (setSel(p), setCat(null), setAvail(null))} />
            </Card>
          ))}

          <Txt variant="h2">My campaigns</Txt>
          {d.campaigns.length === 0 && <Txt variant="caption">No campaigns yet.</Txt>}
          {d.campaigns.map((c: any) => (
            <Card key={c.id} testID={`campaign-${c.id}`}>
              <View style={styles.between}>
                <Txt variant="h3" style={{ flex: 1 }}>{c.product.name} · {c.category_name}</Txt>
                <Badge label={CAMP_STATUS[c.status]?.label ?? c.status} tone={CAMP_STATUS[c.status]?.tone ?? "neutral"} testID={`campaign-status-${c.id}`} />
              </View>
              <Txt variant="caption">{c.id} · Payment {c.payment_ref} · {formatPaise(c.amount_paid)}</Txt>
              {c.starts_at && <Txt variant="caption">Runs {formatIST(c.starts_at)} → {formatIST(c.ends_at)}{c.position ? ` · Position ${c.position}` : ""}</Txt>}
              {c.state === "booked" && <Txt variant="caption">Tracked so far: {c.impressions} impressions · {c.clicks} profile taps</Txt>}
              <View style={{ flexDirection: "row", gap: spacing.sm }}>
                <Button testID={`campaign-receipt-${c.id}`} title="Receipt" small variant="ghost" onPress={() => router.push({ pathname: "/checkout/[id]", params: { id: c.payment_id } })} />
                {c.status === "pending_payment" && <Button testID={`campaign-cancel-${c.id}`} title="Cancel" small variant="danger" onPress={() => cancel(c.id)} />}
              </View>
            </Card>
          ))}
        </ScrollView>
      )}
      <Sheet visible={!!sel} onClose={() => setSel(null)} title={sel?.name ?? ""} testID="promo-sheet">
        <Txt variant="label">Category</Txt>
        {myCats.length === 0 ? <Txt variant="caption">Add an eligible category to your profile first.</Txt> : (
          <ChipWrap>{myCats.map((c) => <Chip key={c.id} testID={`promo-cat-${c.id}`} label={c.name} selected={cat === c.id} onPress={() => chooseCat(c.id)} />)}</ChipWrap>
        )}
        {avail && (avail.eligible ? (
          <Txt variant="body" testID="promo-availability">Estimated: {formatIST(avail.estimated_start)} → {formatIST(avail.estimated_end)}{avail.position ? ` · Position ${avail.position}` : ""}. {avail.note}</Txt>
        ) : <Txt variant="body" color={colors.error} testID="promo-ineligible">{avail.reason}</Txt>)}
        {sel && <Txt variant="caption">You pay {formatPaise(sel.quote.total_payable)} (incl. GST {formatPaise(sel.quote.tax)}). The campaign activates only after Razorpay confirms payment. No leads or bookings are guaranteed.</Txt>}
        <Button testID="promo-pay" title="Proceed to pay" loading={busy} disabled={!avail?.eligible} onPress={buy} />
      </Sheet>
    </View>
  );
}

export default function Page() {
  return <Guard roles={["expert"]}><Growth /></Guard>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 720, width: "100%", alignSelf: "center" },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
});
