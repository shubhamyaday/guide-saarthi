import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, mediaUrl } from "@/src/api";
import { formatIST, formatPaise, priceLabel, serviceTypeInfo } from "@/src/format";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { TempPasswordSheet } from "@/src/components/TempPasswordSheet";
import { Avatar, Badge, Button, Card, Chip, ChipWrap, ErrorView, InfoRow, LoadingView, ScreenHeader, Sheet, StatusBadge, ToggleRow, Txt } from "@/src/components/ui";

const STATUSES = ["pending", "approved", "rejected", "suspended"];

export default function AdminExpertDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["admin-expert", id], queryFn: () => api(`/admin/experts/${id}`) });
  const com = useQuery({ queryKey: ["admin-expert-commercial", id], queryFn: () => api(`/admin/experts/${id}/commercial`) });
  const router = useRouter();
  const cats = useQuery({ queryKey: ["admin-categories"], queryFn: () => api<any[]>("/admin/categories") });
  const [selCats, setSelCats] = useState<string[] | null>(null);
  const [temp, setTemp] = useState<{ email: string; password: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const e = q.data;

  useEffect(() => {
    if (e && selCats === null) setSelCats(e.categories ?? []);
  }, [e, selCats]);

  const refresh = (data?: any) => {
    if (data) queryClient.setQueryData(["admin-expert", id], data);
    queryClient.invalidateQueries({ queryKey: ["admin-experts"] });
    queryClient.invalidateQueries({ queryKey: ["admin-summary"] });
  };

  const update = async (key: string, body: any, msg: string) => {
    setBusy(key);
    try {
      const data = await api(`/admin/experts/${id}`, { method: "PUT", body });
      refresh(data);
      toast(msg, "success");
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setBusy(null);
    }
  };

  const setAccount = async (account_status: string) => {
    setBusy("account");
    try {
      await api(`/admin/users/${id}/account-status`, { method: "POST", body: { account_status } });
      await q.refetch();
      refresh();
      toast(account_status === "active" ? "Login enabled" : "Account suspended", "success");
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setBusy(null);
    }
  };

  const reset = async () => {
    setConfirmReset(false);
    setBusy("reset");
    try {
      const r = await api(`/admin/users/${id}/reset-password`, { method: "POST" });
      setTemp({ email: r.email, password: r.temporary_password });
      q.refetch();
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setBusy(null);
    }
  };

  const moderate = async (sid: string, hidden: boolean) => {
    try {
      await api(`/admin/services/${sid}/moderation`, { method: "POST", body: { hidden, reason: hidden ? "Hidden by admin" : "" } });
      q.refetch();
      toast(hidden ? "Service hidden" : "Service restored", "success");
    } catch (err: any) {
      toast(err.message, "error");
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title={e?.full_name ?? "Expert"} subtitle={e?.email} />
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        <ErrorView onRetry={() => q.refetch()} />
      ) : (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card style={styles.row}>
            <Avatar uri={mediaUrl(e.photo_url, true)} name={e.full_name} size={72} />
            <View style={{ flex: 1, gap: 4 }}>
              <Txt variant="h2">{e.full_name}</Txt>
              <Txt variant="caption">{e.title || "No title yet"}</Txt>
              <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                <StatusBadge status={e.status} testID="admin-expert-status" />
                {e.verified && <Badge label="Verified" tone="gold" testID="admin-expert-verified-badge" />}
                <StatusBadge status={e.account_status} />
              </View>
            </View>
          </Card>

          <Card>
            <Txt variant="h3">Expert status</Txt>
            <ChipWrap>
              {STATUSES.map((s) => (
                <Chip key={s} testID={`admin-expert-set-${s}`} label={s.charAt(0).toUpperCase() + s.slice(1)} selected={e.status === s} onPress={() => e.status !== s && update("status", { status: s }, `Status set to ${s}`)} />
              ))}
            </ChipWrap>
            <Txt variant="caption">Only approved, active experts with published services appear to customers.</Txt>
            <Button testID="admin-expert-verification-review" title={`Verification review${e.verified ? " · Verified" : ""}`} small variant="ghost" icon="shield-checkmark-outline" onPress={() => router.push(`/admin/verification/${id}`)} />
            <ToggleRow testID="admin-expert-featured-toggle" label="Featured" caption="Editorial pick for the Featured Experts section (not paid)" value={!!e.featured} onChange={(v) => update("featured", { featured: v }, v ? "Featured" : "Unfeatured")} />
          </Card>

          {com.data && (
            <Card testID="admin-expert-commercial">
              <Txt variant="h3">Monetization & earnings</Txt>
              <Txt variant="caption">Verification: {com.data.verification_status.replace("_", " ")}</Txt>
              <Txt variant="caption">Net earnings {formatPaise(com.data.earnings_summary.net)} · commission {formatPaise(com.data.earnings_summary.commission)} · available {formatPaise(com.data.earnings_summary.available)} · paid out {formatPaise(com.data.earnings_summary.paid_out)}</Txt>
              {com.data.subscriptions.slice(0, 5).map((s: any) => <Txt key={s.id} variant="caption">Plan {s.plan.name} · {s.status} · {formatIST(s.activated_at)} → {formatIST(s.expires_at)}</Txt>)}
              {com.data.campaigns.slice(0, 5).map((c: any) => <Txt key={c.id} variant="caption">Campaign {c.product.name} · {c.category_name} · {c.status}</Txt>)}
              {com.data.payouts.slice(0, 5).map((p: any) => <Txt key={p.id} variant="caption">Payout {p.ref} · {formatPaise(p.amount)} · {p.status}</Txt>)}
            </Card>
          )}

          <Card>
            <Txt variant="h3">Approved categories</Txt>
            <ChipWrap>
              {(cats.data ?? []).map((c) => {
                const on = (selCats ?? []).includes(c.id);
                return <Chip key={c.id} testID={`admin-expert-category-${c.slug}`} label={c.name} selected={on} onPress={() => setSelCats(on ? selCats!.filter((x) => x !== c.id) : [...(selCats ?? []), c.id])} />;
              })}
            </ChipWrap>
            <Button testID="admin-expert-save-categories" title="Save categories" small variant="secondary" loading={busy === "categories"} onPress={() => update("categories", { categories: selCats }, "Categories saved")} />
          </Card>

          <Card>
            <Txt variant="h3">Account & access</Txt>
            <InfoRow icon="mail-outline" label="Login email" value={e.email} />
            <InfoRow icon="time-outline" label="Last login" value={formatIST(e.last_login_at)} />
            <InfoRow icon="key-outline" label="Password" value={e.must_change_password ? "Temporary — must change on next login" : "Set by expert"} />
            <View style={styles.actions}>
              <Button testID="admin-expert-reset-password" title="Reset password" small variant="ghost" icon="key-outline" loading={busy === "reset"} onPress={() => setConfirmReset(true)} />
              {e.account_status === "active" ? (
                <Button testID="admin-expert-suspend-account" title="Suspend account" small variant="danger" loading={busy === "account"} onPress={() => setAccount("suspended")} />
              ) : (
                <Button testID="admin-expert-activate-account" title="Activate account" small variant="success" loading={busy === "account"} onPress={() => setAccount("active")} />
              )}
            </View>
          </Card>

          <Card>
            <Txt variant="h3">Profile</Txt>
            <InfoRow icon="document-text-outline" label="Biography" value={e.bio || "—"} />
            <InfoRow icon="language-outline" label="Languages" value={(e.languages ?? []).join(", ") || "—"} />
            <InfoRow icon="ribbon-outline" label="Experience" value={`${e.years_experience ?? 0} years`} />
            <InfoRow icon="star-outline" label="Specializations" value={(e.specializations ?? []).join(", ") || "—"} />
            <InfoRow icon="location-outline" label="Service area" value={e.location || "—"} />
            <InfoRow icon="call-outline" label="Call / chat" value={`Calls ${e.call_enabled ? "on" : "off"} · Chats ${e.chat_enabled ? "on" : "off"}`} />
            <Txt variant="caption">Profile updated {formatIST(e.updated_at)}</Txt>
          </Card>

          <Card>
            <Txt variant="h3">Services ({e.services?.length ?? 0})</Txt>
            {(e.services ?? []).length === 0 && <Txt variant="caption">No services yet.</Txt>}
            {(e.services ?? []).map((s: any) => (
              <View key={s.id} style={styles.svc} testID={`admin-expert-service-${s.id}`}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt variant="h3">{s.title}</Txt>
                  <Txt variant="caption">
                    {serviceTypeInfo(s.service_type).short} · {priceLabel(s)}
                  </Txt>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    <StatusBadge status={s.status} />
                    {s.hidden && <Badge label="Hidden" tone="error" />}
                  </View>
                </View>
                <Button testID={`admin-expert-service-toggle-${s.id}`} title={s.hidden ? "Restore" : "Hide"} small variant={s.hidden ? "success" : "danger"} onPress={() => moderate(s.id, !s.hidden)} />
              </View>
            ))}
          </Card>
        </ScrollView>
      )}
      <Sheet visible={confirmReset} onClose={() => setConfirmReset(false)} title="Reset password?" testID="expert-reset-confirm-sheet">
        <Txt variant="body">A new temporary password will be generated. The current password and sessions stop working immediately.</Txt>
        <Button testID="expert-reset-confirm-button" title="Generate temporary password" onPress={reset} />
      </Sheet>
      <TempPasswordSheet data={temp} onClose={() => setTemp(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 800, width: "100%", alignSelf: "center" },
  row: { flexDirection: "row", alignItems: "center" },
  actions: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  svc: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.divider },
});
