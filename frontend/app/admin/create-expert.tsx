import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { TempPasswordSheet } from "@/src/components/TempPasswordSheet";
import { Button, Card, Chip, ChipWrap, Field, ScreenHeader, Txt } from "@/src/components/ui";

export default function CreateExpert() {
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const cats = useQuery({ queryKey: ["admin-categories"], queryFn: () => api<any[]>("/admin/categories") });
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [temp, setTemp] = useState<{ email: string; password: string; id: string } | null>(null);

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) e.email = "Enter a valid email";
    if (name.trim().length < 2) e.name = "Enter the expert's full name";
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const r = await api("/admin/experts", { method: "POST", body: { email: email.trim(), full_name: name.trim(), categories: sel } });
      queryClient.invalidateQueries({ queryKey: ["admin-experts"] });
      queryClient.invalidateQueries({ queryKey: ["admin-summary"] });
      setTemp({ email: r.expert.email, password: r.temporary_password, id: r.expert.id });
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Create expert" subtitle="Generates a one-time temporary password" />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
        <Card>
          <Field testID="create-expert-email-input" label="Email" autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} error={errors.email} />
          <Field testID="create-expert-name-input" label="Full name" autoCapitalize="words" value={name} onChangeText={setName} error={errors.name} />
          <Txt variant="label">Approved categories (optional)</Txt>
          <ChipWrap>
            {(cats.data ?? [])
              .filter((c) => c.active)
              .map((c) => (
                <Chip key={c.id} testID={`create-expert-category-${c.slug}`} label={c.name} selected={sel.includes(c.id)} onPress={() => setSel(sel.includes(c.id) ? sel.filter((x) => x !== c.id) : [...sel, c.id])} />
              ))}
          </ChipWrap>
        </Card>
        <Txt variant="caption">The expert starts in Pending status. Approve them after reviewing their completed profile.</Txt>
        <Button testID="create-expert-submit-button" title="Create expert account" onPress={submit} loading={busy} />
      </KeyboardAwareScrollView>
      <TempPasswordSheet
        data={temp}
        onClose={() => {
          const id = temp?.id;
          setTemp(null);
          router.replace(`/admin/expert/${id}`);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 640, width: "100%", alignSelf: "center" },
});
