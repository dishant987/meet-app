import { logger } from "./logger.js";

const SLOW_MS = 40;

/**
 * Times a call to an outside service (Redis, LiveKit) and logs it when it's slow, so the live logs show
 * where a request's time goes ("slow external call" + label + ms). Results and errors pass through unchanged.
 */
export async function timed<T>(label: string, work: Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await work;
  } finally {
    const ms = Math.round(performance.now() - start);
    if (ms >= SLOW_MS) logger.info({ external: label, ms }, "slow external call");
  }
}
