import { Guard } from "@/src/components/Guard";
import { RoleTabs } from "@/src/components/RoleTabs";

export default function ExpertLayout() {
  return (
    <Guard roles={["expert"]}>
      <RoleTabs
        tabs={[
          { name: "dashboard", label: "Dashboard", icon: "speedometer-outline", sf: "gauge.with.dots.needle.33percent" },
          { name: "expert-bookings", label: "Bookings", icon: "calendar-outline", sf: "calendar" },
          { name: "my-profile", label: "Profile", icon: "person-circle-outline", sf: "person.crop.circle" },
          { name: "services", label: "Services", icon: "sparkles-outline", sf: "sparkles" },
        ]}
      />
    </Guard>
  );
}
