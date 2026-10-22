import React from "react";
import { StyleSheet, View } from "react-native";
import * as Clipboard from "expo-clipboard";

import { useToast } from "@/src/toast";
import { colors, radius, spacing } from "@/src/theme";
import { Button, Sheet, Txt } from "@/src/components/ui";

// Shows a generated temporary password exactly once.
export function TempPasswordSheet({ data, onClose }: { data: { email: string; password: string } | null; onClose: () => void }) {
  const toast = useToast();
  return (
    <Sheet visible={!!data} onClose={onClose} title="Temporary password" testID="temp-password-sheet">
      <Txt variant="body">
        Share these credentials securely with {data?.email}. This password is shown only once — they must change it at first sign in.
      </Txt>
      <View style={styles.box}>
        <Txt variant="caption">Email</Txt>
        <Txt variant="h3" testID="temp-password-email">
          {data?.email}
        </Txt>
        <Txt variant="caption">Temporary password</Txt>
        <Txt variant="title" color={colors.brandPrimary} testID="temp-password-value" style={{ letterSpacing: 1 }}>
          {data?.password}
        </Txt>
      </View>
      <Button
        testID="temp-password-copy-button"
        title="Copy credentials"
        icon="copy-outline"
        onPress={async () => {
          await Clipboard.setStringAsync(`Saarthi login\nEmail: ${data?.email}\nTemporary password: ${data?.password}`);
          toast("Copied to clipboard", "success");
        }}
      />
      <Button testID="temp-password-done-button" title="Done" variant="ghost" onPress={onClose} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.surfaceTertiary, borderRadius: radius.md, padding: spacing.lg, gap: 4, borderWidth: 1, borderColor: colors.brandPrimary },
});
