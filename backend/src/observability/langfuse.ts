import { config } from "../config.js";
import { logger } from "./logger.js";

export function langfuseEnabled(): boolean {
  return Boolean(config.langfusePublicKey && config.langfuseSecretKey);
}

export async function langfuseCallbacks(): Promise<{ handlers: unknown[]; flush: () => Promise<void> }> {
  if (!langfuseEnabled()) return { handlers: [], flush: async () => undefined };
  try {
    const { CallbackHandler } = await import("langfuse-langchain");
    const handler = new CallbackHandler({
      publicKey: config.langfusePublicKey,
      secretKey: config.langfuseSecretKey,
      baseUrl: config.langfuseBaseUrl,
    });
    return {
      handlers: [handler],
      flush: async () => {
        try {
          await handler.flushAsync();
        } catch (err) {
          logger.warn({ err }, "langfuse_flush_failed");
        }
      },
    };
  } catch (err) {
    logger.warn({ err }, "langfuse_handler_unavailable");
    return { handlers: [], flush: async () => undefined };
  }
}
