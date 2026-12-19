// Per-IP limit on chat messages, built on rate-limiter-flexible
// (github.com/animir/node-rate-limiter-flexible) in the two-tier form its wiki documents under
// Options → blockOnConsumed:
// - up to MESSAGES per WINDOW_S seconds; more are refused until the window ends, so a fast person
//   waits seconds at most;
// - an IP that reaches BLOCK_AT attempts within one window, refused ones included, is blocked for
//   BLOCK_S seconds. People read "try again in 7 seconds" and wait; scripts keep firing.
// Counts and blocks live in Redis (REDIS_URL, as in Vercel's chatbot template), so every function
// instance shares them. While Redis is unreachable, or not yet connected on a new instance (18 ms
// measured locally), the library answers from an in-memory limiter per instance (its
// insuranceLimiter) rather than make the visitor wait. Without REDIS_URL, e.g. in local
// development, only the in-memory throttle runs.
//
// Numbers, measured in testing on 2026-12-19: the fastest person sent 2 questions in any 10 seconds.
// MESSAGES allows one more than that. BLOCK_AT is five times that peak, the low end of the 5-10x
// headroom Vercel's firewall guide gives for abuse limits. WINDOW_S and BLOCK_S follow the ones
// used for this before (10 seconds; an hour).
import { createClient } from 'redis';
import { RateLimiterMemory, RateLimiterRedis } from 'rate-limiter-flexible';

export const MESSAGES = 3;
export const WINDOW_S = 10;
export const BLOCK_AT = 10;
export const BLOCK_S = 60 * 60;
const KEY_PREFIX = 'chat';

/**
 * @param {string | undefined} redisUrl
 * @returns {import('rate-limiter-flexible').RateLimiterAbstract}
 */
export function createChatLimiter(redisUrl) {
  if (!redisUrl) return new RateLimiterMemory({ keyPrefix: KEY_PREFIX, points: MESSAGES, duration: WINDOW_S });

  const client = createClient({ url: redisUrl, disableOfflineQueue: true });
  client.on('error', (err) => console.error('assistant: redis', err.message));
  client.connect().catch(() => {}); // reported by the handler above; the insurance limiter covers the gap

  return new RateLimiterRedis({
    storeClient: client,
    useRedisPackage: true,
    keyPrefix: KEY_PREFIX,
    points: MESSAGES,
    duration: WINDOW_S,
    blockOnConsumed: BLOCK_AT,
    blockDuration: BLOCK_S,
    inMemoryBlockOnConsumed: BLOCK_AT,
    inMemoryBlockDuration: BLOCK_S,
    // The library gives its insurance limiter the block duration but not blockOnConsumed, so it would
    // block as soon as its points are used up: its points are BLOCK_AT, never the throttle.
    insuranceLimiter: new RateLimiterMemory({ keyPrefix: KEY_PREFIX, points: BLOCK_AT, duration: WINDOW_S }),
  });
}

/**
 * Counts one message from `ip`.
 * @returns {Promise<number>} 0 when it may go ahead, otherwise milliseconds until it may
 */
export async function waitBeforeMessage(limiter, ip) {
  try {
    await limiter.consume(ip);
    return 0;
  } catch (rejected) {
    if (rejected instanceof Error) {
      console.error('assistant: rate limiter failed, message allowed', rejected.message);
      return 0;
    }
    return Math.max(rejected.msBeforeNext, 1);
  }
}

/** @param {number} ms @returns {string} e.g. "7 seconds" or "59 minutes" */
export function describeWait(ms) {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? 'a minute' : `${minutes} minutes`;
}
