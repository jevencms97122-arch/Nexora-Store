import { useSyncExternalStore } from "react";

const PHONE = "(max-width: 639px)";

/** Narrow screen (phone in portrait): smaller margins, tabs at the bottom. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(PHONE);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(PHONE).matches,
  );
}
