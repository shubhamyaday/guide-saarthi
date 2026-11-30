import React, { useState } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Badge, Button, Card, Chip, ChipRow, ChipWrap, Field, LoadingView, ScreenHeader, Sheet, Txt } from "@/src/components/ui";

const CATS = ["dispute", "payment", "refund", "account", "report", "payout", "other"];

export default function SupportCases() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState("open");
  const [q, setQ] = useState("");
  const list = useQuery({ queryKey: ["admin-cases", status, q], queryFn: () => api(`/admin/support-cases?status=${status}&q=${encodeURIComponent(q)}`) });
  const [form, setForm] = useState<any>(null);
  const [open, setOpen] = useState<any>(null);
  const [note, setNote] = useState("");

  const run = async (fn: () => Promise<any>, ok: string) => {
    try {
      const r = await fn();
      list.refetch();
      toast(ok, "success");
      return r;
    } catch (e: any) {
      toast(e.message, "error");
    }
  };
  const d = list.data;

  return (
    <View style={styles.root}>
      <ScreenHeader title="Support & disputes" subtitle="Cases, reports, internal notes"
        right={<Button testID="case-new" title="New" small icon="add" onPress={() => setForm({ subject: "", description: "", category: "dispute", priority: "normal", user_email: "", related_ref: "" })} />} />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
        refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} tintColor={colors.link} />}>
        <Field testID="case-search" placeholder="Search case ref, subject, email or related ref" value={q} onChangeText={setQ} />
        <ChipRow>{["open", "in_progress", "resolved", "closed", ""].map((s) => <Chip key={s || "all"} testID={`case-filter-${s || "all"}`} label={s ? s.replace("_", " ") : "All"} selected={status === s} onPress={() => setStatus(s)} />)}</ChipRow>
        {form && (
          <Card testID="case-form">
            <Field testID="case-subject" label="Subject" value={form.subject} onChangeText={(v) => setForm({ ...form, subject: v })} />
            <Field testID="case-description" label="Description" multiline value={form.description} onChangeText={(v) => setForm({ ...form, description: v })} />
            <ChipWrap>{CATS.map((c) => <Chip key={c} testID={`case-cat-${c}`} label={c} selected={form.category === c} onPress={() => setForm({ ...form, category: c })} />)}</ChipWrap>
            <ChipWrap>{["low", "normal", "high"].map((c) => <Chip key={c} testID={`case-priority-${c}`} label={c} selected={form.priority === c} onPress={() => setForm({ ...form, priority: c })} />)}</ChipWrap>
            <Field testID="case-email" label="User email (optional)" autoCapitalize="none" value={form.user_email} onChangeText={(v) => setForm({ ...form, user_email: v })} />
            <Field testID="case-ref" label="Related booking / payment / payout ref (optional)" autoCapitalize="characters" value={form.related_ref} onChangeText={(v) => setForm({ ...form, related_ref: v })} />
            <View style={{ flexDirection: "row", gap: spacing.sm }}>
              <Button testID="case-save" title="Create case" small style={{ flex: 1 }} disabled={form.subject.length < 3} onPress={async () => (await run(() => api("/admin/support-cases", { method: "POST", body: form }), "Case created")) && setForm(null)} />
              <Button testID="case-cancel" title="Cancel" small variant="ghost" style={{ flex: 1 }} onPress={() => setForm(null)} />
            </View>
          </Card>
        )}
        {!d ? <LoadingView /> : (
          <>
            {d.cases.map((c: any) => (
              <Card key={c.id} testID={`case-${c.id}`}>
                <View style={styles.between}>
                  <Txt variant="h3" style={{ flex: 1 }}>{c.ref} · {c.subject}</Txt>
                  <Badge label={c.status.replace("_", " ")} tone={c.status === "resolved" || c.status === "closed" ? "success" : c.priority === "high" ? "error" : "gold"} />
                </View>
                <Txt variant="caption">{c.category} · {c.priority} · {c.user_email || "no user"} · {c.related_ref || "—"} · {formatIST(c.created_at)}</Txt>
                <Button testID={`case-open-${c.id}`} title="Notes & status" small variant="ghost" onPress={() => (setOpen(c), setNote(""))} />
              </Card>
            ))}
            <Txt variant="h2">User reports</Txt>
            {d.reports.length === 0 && <Txt variant="caption">No reports.</Txt>}
            {d.reports.map((r: any) => (
              <Card key={r.id} testID={`report-${r.id}`}>
                <View style={styles.between}>
                  <Txt variant="body" style={{ flex: 1 }}>{r.reason}</Txt>
                  <Badge label={r.status} tone={r.status === "resolved" ? "success" : "error"} />
                </View>
                <Txt variant="caption">By {r.reporter_email} · conversation {r.conversation_id.slice(0, 8)} · {formatIST(r.created_at)}{r.resolution ? ` · ${r.resolution}` : ""}</Txt>
                {r.status !== "resolved" && <Button testID={`report-resolve-${r.id}`} title="Mark resolved" small variant="ghost"
                  onPress={() => run(() => api(`/admin/reports/${r.id}/resolve`, { method: "POST", body: { text: "Reviewed by admin" } }), "Report resolved")} />}
              </Card>
            ))}
          </>
        )}
      </KeyboardAwareScrollView>
      <Sheet visible={!!open} onClose={() => setOpen(null)} title={open?.ref ?? ""} testID="case-sheet">
        {open && (
          <KeyboardAwareScrollView style={{ maxHeight: 520 }} contentContainerStyle={{ gap: spacing.sm }} keyboardShouldPersistTaps="handled" bottomOffset={24}>
            <Txt variant="body">{open.description || open.subject}</Txt>
            {open.notes.map((n: any, i: number) => <Txt key={i} variant="caption">{formatIST(n.at)} · {n.by}: {n.text}</Txt>)}
            <Field testID="case-note" label="Internal note / resolution" multiline value={note} onChangeText={setNote} />
            <Button testID="case-add-note" title="Add internal note" small disabled={note.length < 2} onPress={async () => { const r = await run(() => api(`/admin/support-cases/${open.id}/note`, { method: "POST", body: { text: note } }), "Note added"); if (r) { setOpen(r); setNote(""); } }} />
            <ChipWrap>{["in_progress", "resolved", "closed"].map((s) => (
              <Chip key={s} testID={`case-status-${s}`} label={`→ ${s.replace("_", " ")}`} onPress={async () => { const r = await run(() => api(`/admin/support-cases/${open.id}/status`, { method: "POST", body: { status: s, resolution: note } }), "Status updated"); if (r) setOpen(null); }} />
            ))}</ChipWrap>
            <Txt variant="caption">Resolving or closing needs a resolution note in the box above.</Txt>
          </KeyboardAwareScrollView>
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
