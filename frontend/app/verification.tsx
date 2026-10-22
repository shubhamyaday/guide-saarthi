import React, { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, API_URL, getToken } from "@/src/api";
import { formatIST } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { V_STATUS } from "@/src/components/ops";
import { usePhotoPicker } from "@/src/components/usePhotoPicker";
import { Badge, Button, Card, Chip, ChipWrap, Field, IconButton, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";
import { uploadForm } from "@/src/utils/upload";

const ID_TYPES = ["aadhaar", "pan", "passport", "driving_licence", "voter_id", "other"];

function Verification() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["my-verification"], queryFn: () => api("/expert/verification") });
  const { pick, sheet } = usePhotoPicker("upload your verification documents");
  const [f, setF] = useState({ legal_name: "", id_type: "aadhaar", id_last4: "", credentials: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const v = q.data;
  const editable = v && ["not_submitted", "needs_info", "rejected", "revoked"].includes(v.status);
  useEffect(() => {
    if (v?.legal_name) setF({ legal_name: v.legal_name, id_type: v.id_type, id_last4: v.id_last4 ?? "", credentials: v.credentials ?? "" });
  }, [v?.legal_name, v?.id_type, v?.id_last4, v?.credentials]);

  const upload = async (kind: string) => {
    const a = await pick();
    if (!a) return;
    setBusy(kind);
    try {
      const r = await uploadForm(`${API_URL}/expert/verification/documents`, {
        fields: { kind },
        files: { file: { uri: a.uri, name: a.fileName ?? "document.jpg", mimeType: a.mimeType ?? "image/jpeg" } },
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(typeof j.detail === "string" ? j.detail : "Upload failed");
      q.refetch();
      toast("Document uploaded privately", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  const remove = async (id: string) => {
    try {
      await api(`/expert/verification/documents/${id}`, { method: "DELETE" });
      q.refetch();
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const submit = async () => {
    setBusy("submit");
    try {
      await api("/expert/verification/submit", { method: "POST", body: f });
      q.refetch();
      toast("Submitted for review", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Verification" subtitle="Identity & credentials" />
      {!v ? <LoadingView /> : (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card testID="verification-status-card">
            <Badge label={V_STATUS[v.status]?.label ?? v.status} tone={V_STATUS[v.status]?.tone ?? "neutral"} testID="verification-status" />
            {v.status === "needs_info" || v.status === "rejected" || v.status === "revoked" ? (
              <Txt variant="body" color={colors.error} testID="verification-reason">Action required: {v.decision_reason}</Txt>
            ) : v.status === "submitted" ? (
              <Txt variant="body">Our team is reviewing your documents. You'll get an update here.</Txt>
            ) : v.status === "approved" ? (
              <Txt variant="body">Approved {formatIST(v.decided_at)}. The Verified badge is shown on your public profile.</Txt>
            ) : (
              <Txt variant="body">Submit your identity document and any professional credentials. Documents are private and only visible to authorised Saarthi reviewers.</Txt>
            )}
            <Txt variant="caption">{v.disclaimer}</Txt>
          </Card>

          <Card>
            <Txt variant="h3">Documents</Txt>
            {v.documents.length === 0 && <Txt variant="caption">No documents uploaded.</Txt>}
            {v.documents.map((d: any) => (
              <View key={d.id} style={styles.row} testID={`vdoc-${d.id}`}>
                <View style={{ flex: 1 }}>
                  <Txt variant="body">{d.kind === "identity" ? "Identity" : "Credential"} · {d.name}</Txt>
                  <Txt variant="caption">Uploaded {formatIST(d.uploaded_at)}</Txt>
                </View>
                {editable && <IconButton testID={`vdoc-delete-${d.id}`} icon="trash-outline" color={colors.error} onPress={() => remove(d.id)} />}
              </View>
            ))}
            {editable && (
              <View style={{ flexDirection: "row", gap: spacing.sm }}>
                <Button testID="vdoc-upload-identity" title="Add ID photo" small icon="id-card-outline" loading={busy === "identity"} style={{ flex: 1 }} onPress={() => upload("identity")} />
                <Button testID="vdoc-upload-credential" title="Add credential" small variant="ghost" icon="ribbon-outline" loading={busy === "credential"} style={{ flex: 1 }} onPress={() => upload("credential")} />
              </View>
            )}
          </Card>

          {editable && (
            <Card>
              <Field testID="verification-legal-name" label="Legal name (as on ID)" value={f.legal_name} onChangeText={(t) => setF({ ...f, legal_name: t })} />
              <Txt variant="label">ID type</Txt>
              <ChipWrap>{ID_TYPES.map((t) => <Chip key={t} testID={`verification-idtype-${t}`} label={t.replace("_", " ")} selected={f.id_type === t} onPress={() => setF({ ...f, id_type: t })} />)}</ChipWrap>
              <Field testID="verification-last4" label="Last 4 characters of ID number" maxLength={4} autoCapitalize="characters" value={f.id_last4} onChangeText={(t) => setF({ ...f, id_last4: t.replace(/[^A-Za-z0-9]/g, "") })} />
              <Field testID="verification-credentials" label="Professional credentials (optional)" multiline value={f.credentials} onChangeText={(t) => setF({ ...f, credentials: t })} hint="Certifications, training, institutions" />
              <Button testID="verification-submit" title="Submit for review" loading={busy === "submit"} disabled={f.legal_name.length < 2 || f.id_last4.length !== 4} onPress={submit} />
            </Card>
          )}

          {v.history.length > 0 && (
            <Card>
              <Txt variant="h3">History</Txt>
              {v.history.map((h: any, i: number) => <Txt key={i} variant="caption">{formatIST(h.at)} · {h.action}{h.reason ? ` — ${h.reason}` : ""}</Txt>)}
            </Card>
          )}
        </KeyboardAwareScrollView>
      )}
      {sheet}
    </View>
  );
}

export default function Page() {
  return <Guard roles={["expert"]}><Verification /></Guard>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.md, maxWidth: 720, width: "100%", alignSelf: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
});
