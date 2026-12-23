// The limits on paid car lookups that all of the app's servers share.
import type { SharedCount } from "../quoting/photo-check-limit.ts";

export const VEHICLE_LOOKUPS: SharedCount = {
  rpc: "vehicle_lookup_take",
  label: "vehicle-lookup",
  /** Phones on one mobile network can share an address, and a misread plate takes a second try. */
  perVisitor: 15,
  /** All visitors together. PlateAPI's plans have a monthly allowance, so one busy day must not use it all. */
  total: 50,
};
