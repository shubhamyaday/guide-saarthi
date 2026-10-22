import React, { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { dobFromApi, dobToApi, formatDob, formatIST, formatTime12, SEX_OPTIONS } from "@/src/format";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { BirthDetailsForm, BirthValues, emptyBirth, validateBirth } from "@/src/components/BirthDetailsForm";
import { Guard } from "@/src/components/Guard";
import { Avatar, Button, Card, ErrorView, InfoRow, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

function Account() {
  const { user, signOut } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const bottomChrome = insets.bottom;
  const q = useQuery({ queryKey: ["customer-profile"], queryFn: () => api("/customer/profile") });
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<BirthValues>(emptyBirth());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (q.data && !editing) {
      setForm({
        full_name: q.data.full_name ?? "",
        dob: dobFromApi(q.data.dob),
        birth_time: q.data.birth_time ?? "",
        birth_time_unknown: !!q.data.birth_time_unknown,
        sex: q.data.sex ?? "",
        birthplace: q.data.birthplace ?? "",
      });
    }
  }, [q.data, editing]);

  const save = async () => {
    const { errors: e, iso } = validateBirth(form, dobToApi);
    setErrors(e as any);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const data = await api("/customer/profile", {
        method: "PUT",
        body: {
          full_name: form.full_name.trim(),
          dob: iso,
          birth_time: form.birth_time_unknown ? null : form.birth_time,
          birth_time_unknown: form.birth_time_unknown,
          sex: form.sex,
          birthplace: form.birthplace.trim(),
        },
      });
      queryClient.setQueryData(["customer-profile"], data);
      setEditing(false);
      toast("Profile saved", "success");
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const p = q.data;
  return (
    <View style={styles.root}>
      <ScreenHeader title="My profile" testID="account-header" />
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        <ErrorView onRetry={() => q.refetch()} />
      ) : (
        <KeyboardAwareScrollView
          bottomOffset={24}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, { paddingBottom: bottomChrome + spacing.xl }]}
        >
          <Card style={styles.idCard}>
            <Avatar name={p.full_name} size={64} />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="h2" testID="account-name">
                {p.full_name}
              </Txt>
              <Txt variant="caption" testID="account-email">
                {p.email}
              </Txt>
              <Txt variant="caption">Member since {formatIST(user?.created_at, false)}</Txt>
            </View>
          </Card>

          {editing ? (
            <Card>
              <Txt variant="h2">Edit birth details</Txt>
              <BirthDetailsForm values={form} onChange={setForm} errors={errors} />
              <View style={styles.row}>
                <Button testID="account-cancel-button" title="Cancel" variant="ghost" style={{ flex: 1 }} onPress={() => setEditing(false)} />
                <Button testID="account-save-button" title="Save" style={{ flex: 1 }} loading={busy} onPress={save} />
              </View>
            </Card>
          ) : (
            <Card testID="account-birth-details">
              <View style={styles.rowBetween}>
                <Txt variant="h2">Birth details</Txt>
                <Button testID="account-edit-button" title="Edit" small variant="ghost" icon="create-outline" onPress={() => setEditing(true)} />
              </View>
              <InfoRow icon="calendar-outline" label="Date of birth" value={formatDob(p.dob)} />
              <InfoRow icon="time-outline" label="Birth time" value={p.birth_time_unknown ? "Unknown" : formatTime12(p.birth_time)} />
              <InfoRow icon="person-outline" label="Sex" value={SEX_OPTIONS.find((o) => o.value === p.sex)?.label ?? "—"} />
              <InfoRow icon="location-outline" label="Birthplace" value={p.birthplace} />
              <Txt variant="caption">Last updated {formatIST(p.updated_at)}</Txt>
              <View style={styles.privacy}>
                <Txt variant="caption" color={colors.onSurfaceSecondary}>
                  Private to you. Experts never see these details unless you choose to share them for a specific service.
                </Txt>
              </View>
            </Card>
          )}

          <Card>
            <Button testID="account-sessions-button" title="Calls & chats" variant="secondary" icon="call-outline" onPress={() => router.push("/sessions")} />
            <Button testID="account-change-password-button" title="Change password" variant="secondary" icon="key-outline" onPress={() => router.push("/change-password")} />
            <Button
              testID="account-logout-button"
              title="Sign out"
              variant="danger"
              icon="log-out-outline"
              onPress={async () => {
                await signOut();
                router.replace("/login");
              }}
            />
          </Card>
        </KeyboardAwareScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.divider },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 640, width: "100%", alignSelf: "center" },
  idCard: { flexDirection: "row", alignItems: "center" },
  row: { flexDirection: "row", gap: spacing.md },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  privacy: { backgroundColor: colors.purpleSoft, padding: spacing.md, borderRadius: 12 },
});

export default function Page() {
  return (
    <Guard roles={["customer"]}>
      <Account />
    </Guard>
  );
}
