import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BookingList } from "@/src/components/BookingList";
import { ScreenHeader } from "@/src/components/ui";

export default function AdminBookings() {
  const insets = useSafeAreaInsets();
  return <BookingList title="Bookings" search showCustomer bottom={insets.bottom} header={<ScreenHeader title="Bookings" subtitle="Search, review cancellations & refunds" />} />;
}
