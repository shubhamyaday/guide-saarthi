import React, { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { formatIST } from "@/src/format";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Button, Card, ErrorView, Field, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

export default function SupportSettings() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["admin-settings"], queryFn: () => api("/admin/settings") });
  const [phone, setPhone] = useState("");
  const [wa, setWa] = useState("");
  const [hours, setHours] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (q.data) {
      setPhone(q.data.support_phone ?? "");
      setWa(q.data.support_whatsapp ?? "");
      setHours(q.data.support_hours ?? "");
    }
  }, [q.data]);

  const save = async () => {
    setBusy(true);
    try {
      await api("/admin/settings", { method: "PUT", body: { support_phone: phone.trim(), support_whatsapp: wa.trim(), support_hours: hours.trim() } });
      toast("Support contact saved", "success");
      q.refetch();
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Support contact" subtitle="Shown on the Forgot password screen" />
      {q.isLoading ? (
        <LoadingView />
      ) : q.isError ? (
        <ErrorView onRetry={() => q.refetch()} />
      ) : (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card>
            <Field testID="support-phone-input" label="Support phone" placeholder="+91 98765 43210" keyboardType="phone-pad" value={phone} onChangeText={setPhone} />
            <Field testID="support-whatsapp-input" label="WhatsApp number" placeholder="+91 98765 43210" keyboardType="phone-pad" value={wa} onChangeText={setWa} />
            <Field testID="support-hours-input" label="Support hours" placeholder="Mon–Sat, 10 AM – 7 PM IST" value={hours} onChangeText={setHours} />
          </Card>
          <Txt variant="caption">Include the country code. Customers use these to request a password reset; you can then reset it from the Customers tab.</Txt>
          {q.data?.updated_at && <Txt variant="caption">Last updated {formatIST(q.data.updated_at)}</Txt>}
          <Button testID="support-save-button" title="Save" onPress={save} loading={busy} />
        </KeyboardAwareScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 640, width: "100%", alignSelf: "center" },
});
