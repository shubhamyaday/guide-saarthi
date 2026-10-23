import React, { useEffect, useState } from "react";
import { Linking, Platform } from "react-native";
import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Button, Sheet, Txt } from "@/src/components/ui";

const openUrl = (router: ReturnType<typeof useRouter>, data: any) => {
  const url = data?.deeplink || data?.action_url;
  if (!url) return;
  if (String(url).startsWith("http")) Linking.openURL(url);
  else router.push(url);
};

// Native-only: tap handling, device registration (on login and every app open) and a weekly nudge if notifications are blocked.
export function PushManager() {
  const router = useRouter();
  const { user } = useAuth();
  const [nudge, setNudge] = useState(false);

  useEffect(() => {
    if (Platform.OS === "web") return;
    const tapSub = Notifications.addNotificationResponseReceivedListener((r) => openUrl(router, r.notification.request.content.data));
    Notifications.getLastNotificationResponseAsync().then((r) => r && openUrl(router, r.notification.request.content.data));
    (async () => {
      const { status, canAskAgain } = await Notifications.getPermissionsAsync();
      if (status !== "denied" || canAskAgain) return;
      const last = await AsyncStorage.getItem("pushNudgeAt");
      if (last && Date.now() - Number(last) <= 7 * 24 * 3600 * 1000) return;
      setNudge(true);
    })();
    return () => tapSub.remove();
  }, [router]);

  useEffect(() => {
    if (Platform.OS === "web" || !user || user.must_change_password) return;
    (async () => {
      try {
        const { status } = await Notifications.requestPermissionsAsync();
        if (status !== "granted") return;
        const token = await Notifications.getDevicePushTokenAsync();
        await api("/register-push", { method: "POST", body: { user_id: user.id, platform: Platform.OS, device_token: String(token.data) } });
      } catch {
        // Push is optional; never block the app.
      }
    })();
  }, [user?.id, user?.must_change_password]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = async (settings: boolean) => {
    await AsyncStorage.setItem("pushNudgeAt", String(Date.now()));
    setNudge(false);
    if (settings) Linking.openSettings();
  };

  return (
    <Sheet visible={nudge} onClose={() => close(false)} title="Turn on notifications" testID="push-nudge-sheet">
      <Txt variant="body">
        {user?.role === "expert" ? "Allow notifications so your phone rings for incoming calls and chats, even when Saarthi is closed." : "Allow notifications to get session and booking updates."}
      </Txt>
      <Button testID="push-nudge-settings" title="Open Settings" onPress={() => close(true)} />
      <Button testID="push-nudge-later" title="Later" variant="ghost" onPress={() => close(false)} />
    </Sheet>
  );
}
