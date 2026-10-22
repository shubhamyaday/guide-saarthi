import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@react-native-vector-icons/ionicons";

import { maskDate, maskTime, SEX_OPTIONS } from "@/src/format";
import { colors, radius, spacing } from "@/src/theme";
import { Chip, ChipWrap, Field, Txt } from "@/src/components/ui";

export type BirthValues = {
  full_name: string;
  dob: string; // DD/MM/YYYY
  birth_time: string; // HH:MM
  birth_time_unknown: boolean;
  sex: string;
  birthplace: string;
};

export function emptyBirth(): BirthValues {
  return { full_name: "", dob: "", birth_time: "", birth_time_unknown: false, sex: "", birthplace: "" };
}

export function BirthDetailsForm({
  values,
  onChange,
  errors,
}: {
  values: BirthValues;
  onChange: (v: BirthValues) => void;
  errors: Partial<Record<keyof BirthValues, string>>;
}) {
  const set = (patch: Partial<BirthValues>) => onChange({ ...values, ...patch });
  return (
    <View style={st.wrap}>
      <Field
        testID="birth-full-name-input"
        label="Full name"
        placeholder="As you'd like to be addressed"
        value={values.full_name}
        onChangeText={(v) => set({ full_name: v })}
        error={errors.full_name}
        autoCapitalize="words"
      />
      <Field
        testID="birth-dob-input"
        label="Date of birth"
        placeholder="DD/MM/YYYY"
        keyboardType="number-pad"
        value={values.dob}
        onChangeText={(v) => set({ dob: maskDate(v) })}
        error={errors.dob}
        maxLength={10}
      />
      <View style={st.group}>
        <Field
          testID="birth-time-input"
          label="Birth time (24-hour)"
          placeholder={values.birth_time_unknown ? "Marked as unknown" : "HH:MM e.g. 14:30"}
          keyboardType="number-pad"
          value={values.birth_time_unknown ? "" : values.birth_time}
          editable={!values.birth_time_unknown}
          onChangeText={(v) => set({ birth_time: maskTime(v) })}
          error={errors.birth_time}
          maxLength={5}
        />
        <Pressable
          testID="birth-time-unknown-toggle"
          onPress={() => set({ birth_time_unknown: !values.birth_time_unknown, birth_time: "" })}
          style={[st.ghost, values.birth_time_unknown && st.ghostOn]}
        >
          <Ionicons
            name={values.birth_time_unknown ? "checkmark-circle" : "ellipse-outline"}
            size={18}
            color={values.birth_time_unknown ? colors.brandPrimary : colors.muted}
          />
          <Txt variant="label" color={values.birth_time_unknown ? colors.brandSecondary : colors.onSurfaceSecondary}>
            I don't know my birth time
          </Txt>
        </Pressable>
      </View>
      <View style={st.group}>
        <Txt variant="label">Sex</Txt>
        <ChipWrap>
          {SEX_OPTIONS.map((o) => (
            <Chip key={o.value} testID={`birth-sex-${o.value}`} label={o.label} selected={values.sex === o.value} onPress={() => set({ sex: o.value })} />
          ))}
        </ChipWrap>
        {errors.sex && (
          <Txt variant="caption" color={colors.error}>
            {errors.sex}
          </Txt>
        )}
      </View>
      <Field
        testID="birth-place-input"
        label="Birthplace"
        placeholder="City, State, Country"
        value={values.birthplace}
        onChangeText={(v) => set({ birthplace: v })}
        error={errors.birthplace}
        autoCapitalize="words"
      />
      <View style={st.privacy} testID="birth-privacy-note">
        <Ionicons name="lock-closed-outline" size={18} color={colors.brandPrimary} />
        <Txt variant="caption" style={{ flex: 1 }} color={colors.onSurfaceSecondary}>
          Your birth details are private. They are never shared with experts automatically — you will choose what to share when you use a service.
        </Txt>
      </View>
    </View>
  );
}

export function validateBirth(v: BirthValues, dobToApi: (s: string) => string | null) {
  const e: Partial<Record<keyof BirthValues, string>> = {};
  if (v.full_name.trim().length < 2) e.full_name = "Enter your full name";
  const iso = dobToApi(v.dob);
  if (!iso) e.dob = "Enter a valid date as DD/MM/YYYY";
  else if (new Date(iso) > new Date()) e.dob = "Date of birth must be in the past";
  if (!v.birth_time_unknown && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.birth_time)) e.birth_time = "Enter time as HH:MM or mark it unknown";
  if (!v.sex) e.sex = "Choose an option";
  if (v.birthplace.trim().length < 2) e.birthplace = "Enter your birthplace";
  return { errors: e, iso };
}

const st = StyleSheet.create({
  wrap: { gap: spacing.lg },
  group: { gap: spacing.sm },
  ghost: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    alignSelf: "flex-start",
    paddingHorizontal: spacing.md,
    minHeight: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  ghostOn: { borderColor: colors.brandPrimary, backgroundColor: colors.goldSoft },
  privacy: {
    flexDirection: "row",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.purpleSoft,
  },
});
