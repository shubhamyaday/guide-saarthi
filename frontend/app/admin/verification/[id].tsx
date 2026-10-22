import React, { useState } from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { API_URL, api, getToken } from "@/src/api";
import { formatIST } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, radius, spacing } from "@/src/theme";
import { V_STATUS } from "@/src/components/ops";
import { Badge, Button, Card, Field, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

export default function VerificationReview() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["admin-verification", id], queryFn: () => api(`/admin/verifications/${id}`) });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const v = q.data;
  const docUrl = (d: any) => `${API_URL}/admin/verification-docs/${id}/${d.id}?token=${encodeURIComponent(getToken() ?? "")}`;

  const decide = async (decision: string) => {
    setBusy(decision);
    try {
      await api(`/admin/verifications/${id}/decision`, { method: "POST", body: { decision, reason } });
      setReason("");
      q.refetch();
      toast("Decision recorded", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title={v?.expert_name ?? "Verification"} subtitle={v?.expert_email} />
      {!v ? <LoadingView /> : (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card>
            <Badge label={V_STATUS[v.status]?.label ?? v.status} tone={V_STATUS[v.status]?.tone ?? "neutral"} testID="admin-verif-status" />
            <Txt variant="body">Legal name: {v.legal_name ?? "—"} · ID: {v.id_type ?? "—"} ending {v.id_last4 ?? "—"}</Txt>
            {!!v.credentials && <Txt variant="body">Credentials: {v.credentials}</Txt>}
            <Txt variant="caption">Public badge: {v.verified ? "Verified shown" : "Not shown"} · {v.disclaimer}</Txt>
          </Card>
          <Txt variant="h2">Private documents</Txt>
          <Txt variant="caption">Viewing a document is logged in the audit trail.</Txt>
          {v.documents.map((d: any) => (
            <Card key={d.id} testID={`admin-vdoc-${d.id}`}>
              <Txt variant="h3">{d.kind} · {d.name}</Txt>
              <Txt variant="caption">Uploaded {formatIST(d.uploaded_at)}</Txt>
              {d.content_type.startsWith("image/") ? (
                <Image source={{ uri: docUrl(d) }} style={styles.doc} contentFit="contain" />
              ) : (
                <Button testID={`admin-vdoc-open-${d.id}`} title="Open PDF" small variant="ghost" onPress={() => (Platform.OS === "web" ? window.open(docUrl(d), "_blank") : Linking.openURL(docUrl(d)))} />
              )}
            </Card>
          ))}
          <Card>
            <Field testID="admin-verif-reason" label="Reason / note (required except approval; shown to expert)" multiline value={reason} onChangeText={setReason} />
            {v.status === "submitted" && (
              <>
                <Button testID="admin-verif-approve" title="Approve verification" variant="success" loading={busy === "approve"} onPress={() => decide("approve")} />
                <Button testID="admin-verif-request-info" title="Request more information" variant="ghost" loading={busy === "request_info"} disabled={reason.length < 5} onPress={() => decide("request_info")} />
                <Button testID="admin-verif-reject" title="Reject" variant="danger" loading={busy === "reject"} disabled={reason.length < 5} onPress={() => decide("reject")} />
              </>
            )}
            {v.status === "approved" && <Button testID="admin-verif-revoke" title="Revoke verification" variant="danger" loading={busy === "revoke"} disabled={reason.length < 5} onPress={() => decide("revoke")} />}
            {!["submitted", "approved"].includes(v.status) && <Txt variant="caption">No decision available until the expert submits.</Txt>}
          </Card>
          <Card>
            <Txt variant="h3">Decision history</Txt>
            {v.history.map((h: any, i: number) => <Txt key={i} variant="caption">{formatIST(h.at)} · {h.action} by {h.by}{h.reason ? ` — ${h.reason}` : ""}</Txt>)}
          </Card>
        </KeyboardAwareScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 800, width: "100%", alignSelf: "center" },
  doc: { width: "100%", height: 260, borderRadius: radius.md, backgroundColor: colors.surfaceTertiary },
});
