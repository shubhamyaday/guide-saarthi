import React, { useEffect, useState } from "react";
import { Linking, Platform, Pressable, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { API_URL, api, getToken, mediaUrl } from "@/src/api";
import { maskTime } from "@/src/format";
import { usesNativeTabs } from "@/src/navigation";
import { queryClient } from "@/src/query-client";
import { useToast } from "@/src/toast";
import { colors, spacing } from "@/src/theme";
import { uploadForm } from "@/src/utils/upload";
import { TagInput } from "@/src/components/TagInput";
import { Avatar, Button, Card, Chip, ChipWrap, ErrorView, Field, LoadingView, Sheet, StatusBadge, ToggleRow, Txt } from "@/src/components/ui";

const LANG_SUGGEST = ["Hindi", "English", "Marathi", "Gujarati", "Bengali", "Tamil", "Telugu", "Kannada", "Punjabi", "Malayalam"];

type Form = {
  full_name: string;
  title: string;
  bio: string;
  languages: string[];
  years_experience: string;
  specializations: string[];
  categories: string[];
  location: string;
  call_enabled: boolean;
  chat_enabled: boolean;
  available_now: boolean;
  availability_notes: string;
  booking_days: number[];
  booking_start: string;
  booking_end: string;
};

export default function MyProfile() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const prof = useQuery({ queryKey: ["expert-profile"], queryFn: () => api("/expert/profile") });
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api<any[]>("/public/categories") });
  const [form, setForm] = useState<Form | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [perm, setPerm] = useState<"ask" | "settings" | null>(null);

  useEffect(() => {
    if (prof.data && !form) {
      const p = prof.data;
      setForm({
        full_name: p.full_name ?? "",
        title: p.title ?? "",
        bio: p.bio ?? "",
        languages: p.languages ?? [],
        years_experience: String(p.years_experience ?? 0),
        specializations: p.specializations ?? [],
        categories: p.categories ?? [],
        location: p.location ?? "",
        call_enabled: !!p.call_enabled,
        chat_enabled: !!p.chat_enabled,
        available_now: !!p.available_now,
        availability_notes: p.availability_notes ?? "",
        booking_days: p.booking_days ?? [],
        booking_start: p.booking_start ?? "10:00",
        booking_end: p.booking_end ?? "18:00",
      });
    }
  }, [prof.data, form]);

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...(f as Form), ...patch }));

  const pickAndUpload = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.7 });
    if (res.canceled || !res.assets?.[0]) return;
    const a = res.assets[0];
    setUploading(true);
    try {
      const r = await uploadForm(`${API_URL}/expert/photo`, {
        headers: { Authorization: `Bearer ${getToken()}` },
        files: { file: { uri: a.uri, name: a.fileName ?? "photo.jpg", mimeType: a.mimeType ?? "image/jpeg" } },
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error(typeof data?.detail === "string" ? data.detail : "Upload failed");
      queryClient.setQueryData(["expert-profile"], data);
      toast("Photo updated", "success");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setUploading(false);
    }
  };

  const onPhoto = async () => {
    if (Platform.OS === "web") return pickAndUpload();
    const cur = await ImagePicker.getMediaLibraryPermissionsAsync();
    if (cur.granted) return pickAndUpload();
    setPerm(cur.canAskAgain ? "ask" : "settings");
  };

  const requestPerm = async () => {
    const r = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (r.granted) {
      setPerm(null);
      pickAndUpload();
    } else setPerm(r.canAskAgain ? "ask" : "settings");
  };

  const save = async () => {
    if (!form) return;
    const e: Record<string, string> = {};
    if (form.full_name.trim().length < 2) e.full_name = "Enter your full name";
    const yrs = Number(form.years_experience);
    if (!Number.isInteger(yrs) || yrs < 0 || yrs > 80) e.years_experience = "Enter whole years between 0 and 80";
    if (form.categories.length === 0) e.categories = "Choose at least one category";
    const tm = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!tm.test(form.booking_start) || !tm.test(form.booking_end) || form.booking_start >= form.booking_end) e.booking_start = "Enter valid hours, start before end";
    setErrors(e);
    if (Object.keys(e).length) {
      toast("Please fix the highlighted fields", "error");
      return;
    }
    setBusy(true);
    try {
      const data = await api("/expert/profile", { method: "PUT", body: { ...form, full_name: form.full_name.trim(), years_experience: yrs } });
      queryClient.setQueryData(["expert-profile"], data);
      queryClient.invalidateQueries({ queryKey: ["expert-services"] });
      toast("Profile saved", "success");
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const p = prof.data;
  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Txt variant="title">My expert profile</Txt>
      </View>
      {prof.isLoading || !form ? (
        prof.isError ? <ErrorView onRetry={() => prof.refetch()} /> : <LoadingView />
      ) : (
        <KeyboardAwareScrollView
          bottomOffset={24}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, { paddingBottom: bottomChrome + spacing.xl }]}
        >
          <Card style={styles.photoRow}>
            <Avatar testID="expert-profile-photo-preview" uri={mediaUrl(p.photo_url, true)} name={form.full_name} size={84} />
            <View style={{ flex: 1, gap: spacing.sm }}>
              <Button testID="expert-photo-upload-button" title={p.photo_url ? "Change photo" : "Add photo"} small variant="ghost" icon="camera-outline" loading={uploading} onPress={onPhoto} />
              <Txt variant="caption">Square JPG or PNG, under 6 MB.</Txt>
            </View>
          </Card>

          <Card testID="expert-admin-controlled">
            <Txt variant="h3">Managed by Saarthi</Txt>
            <View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "center" }}>
              <Txt variant="caption">Account:</Txt>
              <StatusBadge status={p.status} />
              <Txt variant="caption">Verification:</Txt>
              <StatusBadge status={p.verified ? "verified" : "not verified"} />
            </View>
            <Txt variant="caption">Status and verification can only be changed by an administrator.</Txt>
          </Card>

          <Card>
            <Txt variant="h2">Basics</Txt>
            <Field testID="expert-full-name-input" label="Full name" value={form.full_name} onChangeText={(v) => set({ full_name: v })} error={errors.full_name} />
            <Field testID="expert-title-input" label="Professional title" placeholder="e.g. Vedic Astrologer" value={form.title} onChangeText={(v) => set({ title: v })} maxLength={100} />
            <Field testID="expert-bio-input" label="Biography" placeholder="Tell customers about your journey and approach" multiline value={form.bio} onChangeText={(v) => set({ bio: v })} maxLength={3000} />
            <Field
              testID="expert-experience-input"
              label="Years of experience"
              keyboardType="number-pad"
              value={form.years_experience}
              onChangeText={(v) => set({ years_experience: v.replace(/\D/g, "").slice(0, 2) })}
              error={errors.years_experience}
            />
            <Field testID="expert-location-input" label="Service area / location" placeholder="e.g. Pune, or Online across India" value={form.location} onChangeText={(v) => set({ location: v })} />
          </Card>

          <Card>
            <Txt variant="h2">Categories</Txt>
            <Txt variant="caption">Choose the categories you're approved to serve.</Txt>
            <ChipWrap>
              {(cats.data ?? []).map((c) => {
                const on = form.categories.includes(c.id);
                return (
                  <Chip
                    key={c.id}
                    testID={`expert-category-${c.slug}`}
                    label={c.name}
                    selected={on}
                    onPress={() => set({ categories: on ? form.categories.filter((x) => x !== c.id) : [...form.categories, c.id] })}
                  />
                );
              })}
            </ChipWrap>
            {errors.categories && (
              <Txt variant="caption" color={colors.error}>
                {errors.categories}
              </Txt>
            )}
          </Card>

          <Card>
            <TagInput testID="expert-languages" label="Languages" placeholder="Add a language" values={form.languages} onChange={(v) => set({ languages: v })} suggestions={LANG_SUGGEST} />
          </Card>
          <Card>
            <TagInput testID="expert-specializations" label="Specializations" placeholder="e.g. Career, Marriage, Kundli matching" values={form.specializations} onChange={(v) => set({ specializations: v })} />
          </Card>

          <Card>
            <Txt variant="h2">Call & chat preferences</Txt>
            <ToggleRow testID="expert-call-enabled-toggle" label="Accept voice calls" caption="Rates come from your per-minute voice services" value={form.call_enabled} onChange={(v) => set({ call_enabled: v })} />
            <ToggleRow testID="expert-chat-enabled-toggle" label="Accept chats" caption="Rates come from your per-minute chat services" value={form.chat_enabled} onChange={(v) => set({ chat_enabled: v })} />
            <Field testID="expert-availability-notes-input" label="Usual availability" placeholder="e.g. Mon–Sat, 10 AM – 6 PM IST" value={form.availability_notes} onChangeText={(v) => set({ availability_notes: v })} maxLength={300} />
          </Card>

          <Card testID="expert-booking-hours">
            <Txt variant="h2">Booking hours (IST)</Txt>
            <Txt variant="caption">Customers can book scheduled consultations in these hours. Booked slots are blocked automatically.</Txt>
            <ChipWrap>
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => {
                const on = form.booking_days.includes(i);
                return <Chip key={d} testID={`expert-booking-day-${i}`} label={d} selected={on} onPress={() => set({ booking_days: on ? form.booking_days.filter((x) => x !== i) : [...form.booking_days, i] })} />;
              })}
            </ChipWrap>
            <View style={{ flexDirection: "row", gap: spacing.md }}>
              <View style={{ flex: 1 }}>
                <Field testID="expert-booking-start-input" label="From (HH:MM)" keyboardType="number-pad" maxLength={5} value={form.booking_start} onChangeText={(v) => set({ booking_start: maskTime(v) })} error={errors.booking_start} />
              </View>
              <View style={{ flex: 1 }}>
                <Field testID="expert-booking-end-input" label="To (HH:MM)" keyboardType="number-pad" maxLength={5} value={form.booking_end} onChangeText={(v) => set({ booking_end: maskTime(v) })} />
              </View>
            </View>
          </Card>

          <Button testID="expert-profile-save-button" title="Save profile" onPress={save} loading={busy} />
        </KeyboardAwareScrollView>
      )}

      <Sheet visible={!!perm} onClose={() => setPerm(null)} title="Photo access" testID="photo-permission-sheet">
        <View style={{ flexDirection: "row", gap: spacing.md, alignItems: "center" }}>
          <Ionicons name="images-outline" size={28} color={colors.brandPrimary} />
          <Txt variant="body" style={{ flex: 1 }}>
            {perm === "settings"
              ? "Photo access is turned off. Enable it in Settings to choose a profile photo."
              : "Allow access to your photos so you can choose a profile picture customers will see."}
          </Txt>
        </View>
        {perm === "settings" ? (
          <Button testID="photo-permission-open-settings" title="Open Settings" onPress={() => (setPerm(null), Linking.openSettings())} />
        ) : (
          <Button testID="photo-permission-continue" title="Continue" onPress={requestPerm} />
        )}
        <Pressable testID="photo-permission-not-now" onPress={() => setPerm(null)} style={{ alignSelf: "center", padding: spacing.sm }}>
          <Txt variant="label" color={colors.muted}>
            Not now
          </Txt>
        </Pressable>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.divider },
  content: { padding: spacing.lg, gap: spacing.lg, maxWidth: 720, width: "100%", alignSelf: "center" },
  photoRow: { flexDirection: "row", alignItems: "center", gap: spacing.lg },
});
