import React, { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { SERVICE_TYPES, ServiceType } from "@/src/format";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { Guard } from "@/src/components/Guard";
import { Button, Card, Chip, ChipWrap, ErrorView, Field, LoadingView, ScreenHeader, Txt } from "@/src/components/ui";

type Form = {
  title: string;
  category_id: string;
  description: string;
  price: string;
  service_type: ServiceType | "";
  duration_minutes: string;
  delivery_time: string;
  instructions: string;
  availability: string;
};
const EMPTY: Form = { title: "", category_id: "", description: "", price: "", service_type: "", duration_minutes: "", delivery_time: "", instructions: "", availability: "" };

function Editor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === "new";
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const prof = useQuery({ queryKey: ["expert-profile"], queryFn: () => api("/expert/profile") });
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api<any[]>("/public/categories") });
  const svc = useQuery({ queryKey: ["expert-service", id], queryFn: () => api(`/expert/services/${id}`), enabled: !isNew });
  const [form, setForm] = useState<Form | null>(isNew ? EMPTY : null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isNew && svc.data && !form) {
      const s = svc.data;
      setForm({
        title: s.title,
        category_id: s.category_id,
        description: s.description,
        price: String(s.price),
        service_type: s.service_type,
        duration_minutes: s.duration_minutes ? String(s.duration_minutes) : "",
        delivery_time: s.delivery_time ?? "",
        instructions: s.instructions ?? "",
        availability: s.availability ?? "",
      });
    }
  }, [svc.data, isNew, form]);

  const set = (p: Partial<Form>) => setForm((f) => ({ ...(f as Form), ...p }));
  const myCats = (cats.data ?? []).filter((c) => prof.data?.categories?.includes(c.id));
  const typeInfo = SERVICE_TYPES.find((t) => t.value === form?.service_type);

  const save = async () => {
    if (!form) return;
    const e: Record<string, string> = {};
    if (form.title.trim().length < 3) e.title = "Enter a title (at least 3 characters)";
    if (!form.category_id) e.category_id = "Choose a category";
    if (!form.service_type) e.service_type = "Choose a service type";
    const price = Number(form.price);
    if (form.price === "" || Number.isNaN(price) || price < 0) e.price = "Enter a valid price";
    if (form.description.trim().length < 10) e.description = "Describe the service (at least 10 characters)";
    const dur = form.duration_minutes ? Number(form.duration_minutes) : null;
    if (dur !== null && (!Number.isInteger(dur) || dur < 1)) e.duration_minutes = "Enter whole minutes";
    setErrors(e);
    if (Object.keys(e).length) {
      toast("Please fix the highlighted fields", "error");
      return;
    }
    setBusy(true);
    try {
      const body = {
        title: form.title.trim(),
        category_id: form.category_id,
        description: form.description.trim(),
        price,
        service_type: form.service_type,
        duration_minutes: dur,
        delivery_time: form.delivery_time.trim(),
        instructions: form.instructions.trim(),
        availability: form.availability.trim(),
      };
      if (isNew) await api("/expert/services", { method: "POST", body });
      else await api(`/expert/services/${id}`, { method: "PUT", body });
      await queryClient.invalidateQueries({ queryKey: ["expert-services"] });
      queryClient.removeQueries({ queryKey: ["expert-service", id] });
      toast(isNew ? "Service saved as draft. Publish it when ready." : "Service updated", "success");
      router.back();
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const loading = prof.isLoading || cats.isLoading || (!isNew && svc.isLoading) || !form;
  return (
    <View style={styles.root}>
      <ScreenHeader title={isNew ? "New service" : "Edit service"} subtitle="Prices are set by you" />
      {svc.isError ? (
        <ErrorView onRetry={() => svc.refetch()} />
      ) : loading ? (
        <LoadingView />
      ) : (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Card>
            <Field testID="service-title-input" label="Service title" placeholder="e.g. Detailed Kundli Report" value={form!.title} onChangeText={(v) => set({ title: v })} error={errors.title} maxLength={100} />
            <Txt variant="label">Category</Txt>
            {myCats.length === 0 ? (
              <Txt variant="caption" color={colors.error} testID="service-no-categories">
                Add categories to your profile first.
              </Txt>
            ) : (
              <ChipWrap>
                {myCats.map((c) => (
                  <Chip key={c.id} testID={`service-category-${c.slug}`} label={c.name} selected={form!.category_id === c.id} onPress={() => set({ category_id: c.id })} />
                ))}
              </ChipWrap>
            )}
            {errors.category_id && <Txt variant="caption" color={colors.error}>{errors.category_id}</Txt>}
          </Card>
          <Card>
            <Txt variant="label">Service type</Txt>
            <ChipWrap>
              {SERVICE_TYPES.map((t) => (
                <Chip key={t.value} testID={`service-type-${t.value}`} label={t.label} icon={t.icon as any} selected={form!.service_type === t.value} onPress={() => set({ service_type: t.value })} />
              ))}
            </ChipWrap>
            {errors.service_type && <Txt variant="caption" color={colors.error}>{errors.service_type}</Txt>}
            <Field
              testID="service-price-input"
              label={typeInfo?.perMinute ? "Rate per minute (₹)" : "Price (₹)"}
              placeholder="0"
              keyboardType="decimal-pad"
              value={form!.price}
              onChangeText={(v) => set({ price: v.replace(/[^\d.]/g, "") })}
              error={errors.price}
            />
            {form!.service_type === "digital" ? (
              <Field testID="service-delivery-input" label="Estimated delivery time" placeholder="e.g. 3 working days" value={form!.delivery_time} onChangeText={(v) => set({ delivery_time: v })} />
            ) : (
              <Field
                testID="service-duration-input"
                label={["voice_per_min", "chat_per_min"].includes(form!.service_type) ? "Session duration (minutes) — leave empty for unlimited" : "Duration (minutes)"}
                keyboardType="number-pad"
                value={form!.duration_minutes}
                onChangeText={(v) => set({ duration_minutes: v.replace(/\D/g, "").slice(0, 5) })}
                error={errors.duration_minutes}
              />
            )}
          </Card>
          <Card>
            <Field testID="service-description-input" label="Description" multiline placeholder="What does the customer receive?" value={form!.description} onChangeText={(v) => set({ description: v })} error={errors.description} maxLength={3000} />
            <Field testID="service-instructions-input" label="Customer instructions" multiline placeholder="What should customers prepare or share?" value={form!.instructions} onChangeText={(v) => set({ instructions: v })} maxLength={2000} />
            <Field testID="service-availability-input" label="Availability / scheduling requirements" placeholder="e.g. Book 24 hours in advance" value={form!.availability} onChangeText={(v) => set({ availability: v })} maxLength={500} />
          </Card>
          <Button testID="service-save-button" title={isNew ? "Save as draft" : "Save changes"} onPress={save} loading={busy} disabled={myCats.length === 0} />
        </KeyboardAwareScrollView>
      )}
    </View>
  );
}

export default function Page() {
  return (
    <Guard roles={["expert"]}>
      <Editor />
    </Guard>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 720, width: "100%", alignSelf: "center" },
});
