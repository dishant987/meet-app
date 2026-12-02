import { useSyncExternalStore } from "react";

// 1024px and up: full sidebar, pop-ups bottom-left. Below (tablets, phones) the space is narrower than it looks.
const WIDE = "(min-width: 1024px)";

/** True on desktop-size screens; updates when the window is resized or the tablet is turned. */
export const useWide = () =>
  useSyncExternalStore(
    (cb) => {
      const mq = matchMedia(WIDE);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => matchMedia(WIDE).matches,
  );
