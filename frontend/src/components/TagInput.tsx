import React, { useState } from "react";
import { StyleSheet, View } from "react-native";

import { colors, spacing } from "@/src/theme";
import { Button, Chip, ChipWrap, Field, Txt } from "@/src/components/ui";

// Free-form tag list (languages, specializations) with optional quick suggestions.
export function TagInput({
  label,
  values,
  onChange,
  suggestions = [],
  placeholder,
  testID,
}: {
  label: string;
  values: string[];
  onChange: (v: string[]) => void;
  suggestions?: string[];
  placeholder: string;
  testID: string;
}) {
  const [text, setText] = useState("");
  const add = (v: string) => {
    const x = v.trim();
    if (!x || values.some((y) => y.toLowerCase() === x.toLowerCase())) return;
    onChange([...values, x]);
    setText("");
  };
  const rest = suggestions.filter((s) => !values.some((v) => v.toLowerCase() === s.toLowerCase()));
  return (
    <View style={st.wrap}>
      <View style={st.row}>
        <View style={{ flex: 1 }}>
          <Field
            testID={`${testID}-input`}
            label={label}
            placeholder={placeholder}
            value={text}
            onChangeText={setText}
            onSubmitEditing={() => add(text)}
            returnKeyType="done"
            blurOnSubmit={false}
          />
        </View>
        <Button testID={`${testID}-add-button`} title="Add" small variant="secondary" onPress={() => add(text)} style={st.add} />
      </View>
      {values.length > 0 && (
        <ChipWrap>
          {values.map((v) => (
            <Chip key={v} testID={`${testID}-chip-${v}`} label={`${v}  ✕`} selected onPress={() => onChange(values.filter((x) => x !== v))} />
          ))}
        </ChipWrap>
      )}
      {rest.length > 0 && (
        <View style={{ gap: spacing.xs }}>
          <Txt variant="caption" color={colors.muted}>
            Suggestions
          </Txt>
          <ChipWrap>
            {rest.map((s) => (
              <Chip key={s} testID={`${testID}-suggest-${s}`} label={`+ ${s}`} onPress={() => add(s)} />
            ))}
          </ChipWrap>
        </View>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  add: { marginBottom: 6 },
});
