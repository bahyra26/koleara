"use node";

import tls from "node:tls";
import { v } from "convex/values";
import { env, internalAction } from "./_generated/server";
import { buildMimeEmail, isValidSmtpEmailAddress } from "./lib/mime";

const SMTP_TIMEOUT_MS = 15_000;

async function sendSmtpOverTls(params: {
  user: string;
  appPassword: string;
  fromAddress: string;
  toAddress: string;
  rawMime: string;
}): Promise<void> {
  return await new Promise<void>((resolve, reject) => {
    const socket = tls.connect({
      host: "smtp.gmail.com",
      port: 465,
      servername: "smtp.gmail.com",
    });

    let settled = false;
    let buffer = "";
    const currentLines: string[] = [];
    let waiter: ((reply: { code: number; message: string }) => void) | null = null;
    const queuedReplies: Array<{ code: number; message: string }> = [];

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };

    socket.setTimeout(SMTP_TIMEOUT_MS, () => {
      finish(new Error("Gmail SMTP connection timed out"));
    });

    socket.on("error", (err) => {
      finish(err);
    });

    socket.on("close", () => {
      if (!settled) {
        finish(new Error("Gmail SMTP connection closed unexpectedly"));
      }
    });

    const dispatchReply = (reply: { code: number; message: string }) => {
      if (waiter) {
        const fn = waiter;
        waiter = null;
        fn(reply);
      } else {
        queuedReplies.push(reply);
      }
    };

    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let idx = buffer.indexOf("\r\n");
      while (idx !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        currentLines.push(line);
        const match = /^(\d{3})(?: |$)/.exec(line);
        if (match) {
          const code = Number(match[1]);
          const message = currentLines.join("\n");
          currentLines.length = 0;
          dispatchReply({ code, message });
        }
        idx = buffer.indexOf("\r\n");
      }
    });

    const readReply = (): Promise<{ code: number; message: string }> => {
      const next = queuedReplies.shift();
      if (next) return Promise.resolve(next);
      return new Promise((res) => {
        waiter = res;
      });
    };

    const sendCommand = async (cmd: string, expectedCode: number) => {
      socket.write(`${cmd}\r\n`);
      const reply = await readReply();
      if (reply.code !== expectedCode) {
        throw new Error(
          `Gmail SMTP expected ${expectedCode}, got ${reply.code}: ${reply.message.slice(0, 160)}`,
        );
      }
    };

    (async () => {
      try {
        const greeting = await readReply();
        if (greeting.code !== 220) {
          throw new Error(`Gmail SMTP greeting failed: ${greeting.message}`);
        }

        await sendCommand("EHLO koleara.local", 250);

        const authToken = Buffer.from(
          `\0${params.user}\0${params.appPassword}`,
          "utf8",
        ).toString("base64");
        await sendCommand(`AUTH PLAIN ${authToken}`, 235);
        await sendCommand(`MAIL FROM:<${params.fromAddress}>`, 250);
        await sendCommand(`RCPT TO:<${params.toAddress}>`, 250);
        await sendCommand("DATA", 354);
        await sendCommand(`${params.rawMime}\r\n.`, 250);

        socket.write("QUIT\r\n");
        finish();
      } catch (err) {
        finish(err instanceof Error ? err : new Error("Gmail SMTP failure"));
      }
    })();
  });
}

export const sendViaGmailSmtp = internalAction({
  args: {
    to: v.string(),
    subject: v.string(),
    html: v.string(),
    text: v.optional(v.string()),
  },
  returns: v.object({
    sent: v.boolean(),
    error: v.optional(v.string()),
  }),
  handler: async (_ctx, args) => {
    const user = env.GMAIL_USER?.trim();
    const appPassword = env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "").trim();
    if (!user || !appPassword) {
      return {
        sent: false,
        error: "GMAIL_USER or GMAIL_APP_PASSWORD is not configured.",
      };
    }

    const fromName = env.GMAIL_FROM_NAME?.trim() || "KOLEARA ITS";
    const built = buildMimeEmail({
      fromEmail: user,
      fromName,
      toEmail: args.to,
      subject: args.subject,
      html: args.html,
      text: args.text,
    });

    if (
      !isValidSmtpEmailAddress(built.fromAddress) ||
      !isValidSmtpEmailAddress(built.toAddress)
    ) {
      return {
        sent: false,
        error: "Invalid sender or recipient email address for SMTP delivery.",
      };
    }

    try {
      await sendSmtpOverTls({
        user: built.fromAddress,
        appPassword,
        fromAddress: built.fromAddress,
        toAddress: built.toAddress,
        rawMime: built.rawMime,
      });
      return { sent: true };
    } catch (error) {
      return {
        sent: false,
        error: error instanceof Error ? error.message : "Gmail SMTP error",
      };
    }
  },
});
