import { useSafeAreaInsets } from "react-native-safe-area-context";

import { usesNativeTabs } from "@/src/navigation";
import { BookingList } from "@/src/components/BookingList";

export default function CustomerBookings() {
  const insets = useSafeAreaInsets();
  return <BookingList title="My bookings" bottom={usesNativeTabs ? insets.bottom : 0} />;
}
