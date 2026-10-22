import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST, formatPaise, PAYMENT_STATUS } from "@/src/format";
import { colors, spacing } from "@/src/theme";
import { CAMP_STATUS, PO_STATUS } from "@/src/components/ops";
import { Card, Field, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

function Row({ testID, title, caption, onPress }: { testID: string; title: string; caption: string; onPress?: () => void }) {
  return (
    <Pressable testID={testID} onPress={onPress} disabled={!onPress}>
      <Card style={{ gap: 2, padding: spacing.md }}>
        <Txt variant="h3">{title}</Txt>
        <Txt variant="caption">{caption}</Txt>
      </Card>
    </Pressable>
  );
}

export default function AdminSearch() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState("");
  const r = useQuery({ queryKey: ["admin-search", q], queryFn: () => api(`/admin/search?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2 });
  const d = r.data;
  const group = (title: string, items: any[], render: (x: any) => React.ReactNode) =>
    items.length > 0 && (
      <View style={{ gap: spacing.sm }} key={title}>
        <Txt variant="h2">{title} ({items.length})</Txt>
        {items.map(render)}
      </View>
    );
  return (
    <View style={styles.root}>
      <ScreenHeader title="Search" subtitle="Bookings, sessions, payments, promotions, payouts" />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
        <Field testID="admin-search-input" placeholder="Reference, email, name, Razorpay ID…" autoCapitalize="none" value={q} onChangeText={setQ} autoFocus />
        {r.isFetching && <LoadingView />}
        {d && (
          <>
            {group("Bookings", d.bookings, (b) => <Row key={b.id} testID={`search-booking-${b.id}`} title={`${b.ref} · ${b.service.title}`} caption={`${b.customer_email} · ${b.expert_name} · ${b.status} · ${formatPaise(b.amount)} · ${formatIST(b.created_at)}`} onPress={() => router.push(`/booking/${b.id}`)} />)}
            {group("Sessions", d.sessions, (s) => <Row key={s.id} testID={`search-session-${s.id}`} title={`${s.ref} · ${s.kind}`} caption={`${s.customer_name} ↔ ${s.expert_name} · ${s.status} · ${formatPaise(s.charge ?? 0)} · ${formatIST(s.created_at)}`} onPress={() => router.push(`/session/${s.id}`)} />)}
            {group("Payments", d.payments, (p) => <Row key={p.id} testID={`search-payment-${p.id}`} title={`${p.ref} · ${p.pack_name}`} caption={`${p.user_email} · ${p.purpose ?? "wallet top-up"} · ${PAYMENT_STATUS[p.status] ?? p.status} · ${formatPaise(p.quote.total_payable)} · ${formatIST(p.created_at)}`} />)}
            {group("Promotions", d.campaigns, (c) => <Row key={c.id} testID={`search-campaign-${c.id}`} title={`${c.id} · ${c.product.name}`} caption={`${c.expert_name} · ${c.category_name} · ${CAMP_STATUS[c.status]?.label ?? c.status}`} onPress={() => router.push("/admin/promotions")} />)}
            {group("Payouts", d.payouts, (p) => <Row key={p.id} testID={`search-payout-${p.id}`} title={`${p.ref} · ${formatPaise(p.amount)}`} caption={`${p.expert_email} · ${PO_STATUS[p.status]?.label ?? p.status} · ${formatIST(p.created_at)}`} onPress={() => router.push(`/admin/payout/${p.id}`)} />)}
            {Object.values(d).every((x: any) => x.length === 0) && <Txt variant="caption" testID="admin-search-empty">No matches.</Txt>}
          </>
        )}
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
});
