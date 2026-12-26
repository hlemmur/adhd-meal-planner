export function webhook(
  secret: string,
  chatId: number,
  enqueue: (id: number, payload: unknown) => Promise<void>,
  answer?: (id: string) => Promise<void>,
) {
  return async (request: Request) => {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const header = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (!secret || header !== secret) return new Response(null, { status: 401 });
    const update = await request.json().catch(() => null);
    if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0) {
      return new Response(null, { status: 400 });
    }
    const callback = update.callback_query;
    const message = callback?.message ?? update.message;
    if (!message) return new Response(null, { status: 400 });
    if (
      message.chat?.type !== "private" || message.chat.id !== chatId ||
      (callback ?? message).from?.id !== chatId
    ) {
      return new Response(null, { status: 403 });
    }
    if (
      callback
        ? typeof callback.data !== "string"
        : typeof message.text !== "string" && typeof message.document?.file_id !== "string" &&
          !(Array.isArray(message.photo) && message.photo.length &&
            message.photo.every((p: { file_id?: unknown }) => typeof p?.file_id === "string"))
    ) {
      return new Response(null, { status: 400 });
    }
    try {
      if (callback && answer && typeof callback.id === "string") {
        await answer(callback.id).catch(() => {});
      }
      await enqueue(update.update_id, callback ?? message);
      return new Response(null, { status: 200 });
    } catch {
      return new Response(null, { status: 503 });
    }
  };
}
