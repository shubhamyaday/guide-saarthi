import React, { useState } from "react";
import { Linking, Platform, Pressable } from "react-native";
import * as ImagePicker from "expo-image-picker";

import { spacing } from "@/src/theme";
import { Button, Sheet, Txt } from "@/src/components/ui";

// Contextual photo-library permission flow: explain → ask → (if blocked) Open Settings.
export function usePhotoPicker(reason: string) {
  const [perm, setPerm] = useState<null | "ask" | "blocked">(null);
  const [resolver, setResolver] = useState<((a: ImagePicker.ImagePickerAsset | null) => void) | null>(null);

  const launch = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.8 });
    return res.canceled ? null : res.assets[0];
  };

  const pick = async (): Promise<ImagePicker.ImagePickerAsset | null> => {
    if (Platform.OS === "web") return launch();
    const cur = await ImagePicker.getMediaLibraryPermissionsAsync();
    if (cur.granted) return launch();
    return new Promise((resolve) => {
      setResolver(() => resolve);
      setPerm(cur.canAskAgain ? "ask" : "blocked");
    });
  };

  const close = (a: ImagePicker.ImagePickerAsset | null) => {
    setPerm(null);
    resolver?.(a);
    setResolver(null);
  };

  const request = async () => {
    const r = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (r.granted) close(await launch());
    else if (!r.canAskAgain) setPerm("blocked");
    else close(null);
  };

  const sheet = (
    <Sheet visible={!!perm} onClose={() => close(null)} title="Photo access" testID="photo-permission-sheet">
      <Txt variant="body">{perm === "blocked" ? `Photo access is turned off. Enable it in Settings to ${reason}.` : `Allow photo access to ${reason}.`}</Txt>
      {perm === "blocked" ? (
        <Button testID="photo-permission-open-settings" title="Open Settings" onPress={() => (close(null), Linking.openSettings())} />
      ) : (
        <Button testID="photo-permission-continue" title="Continue" onPress={request} />
      )}
      <Pressable testID="photo-permission-not-now" onPress={() => close(null)} style={{ alignSelf: "center", padding: spacing.sm }}>
        <Txt variant="label">Not now</Txt>
      </Pressable>
    </Sheet>
  );
  return { pick, sheet };
}
