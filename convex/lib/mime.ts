function utf8ToBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function wrapBase64(input: string): string {
  const encoded = utf8ToBase64(input);
  return encoded.replace(/.{1,76}/g, "$&\r\n").trimEnd();
}

function encodeMimeWord(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  return `=?UTF-8?B?${utf8ToBase64(clean)}?=`;
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<\/(p|div|h1|h2|h3|li|tr|br)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const SMTP_ADDRESS_REGEX =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

export function sanitizeSmtpAddress(raw: string): string {
  const firstLine = raw.split(/[\r\n]/)[0] ?? "";
  return firstLine.replace(/[<> ]+/g, "").trim();
}

export function isValidSmtpEmailAddress(raw: string): boolean {
  const clean = raw.trim();
  return clean.length >= 5 && clean.length <= 254 && SMTP_ADDRESS_REGEX.test(clean);
}

export function buildMimeEmail(params: {
  fromEmail: string;
  fromName: string;
  toEmail: string;
  subject: string;
  html: string;
  text?: string;
}): { fromAddress: string; toAddress: string; rawMime: string } {
  const fromAddress = sanitizeSmtpAddress(params.fromEmail);
  const toAddress = sanitizeSmtpAddress(params.toEmail);
  const safeSubject = params.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 180);
  const plainBody =
    (params.text?.trim() || htmlToPlainText(params.html)) || safeSubject;
  const boundary = `koleara_${crypto.randomUUID().replace(/-/g, "")}`;
  const domain = fromAddress.split("@")[1] || "gmail.com";

  const headers = [
    `From: ${encodeMimeWord(params.fromName)} <${fromAddress}>`,
    `To: <${toAddress}>`,
    `Subject: ${encodeMimeWord(safeSubject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const body = [
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(plainBody),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(params.html),
    `--${boundary}--`,
  ];

  return {
    fromAddress,
    toAddress,
    rawMime: `${headers.join("\r\n")}\r\n\r\n${body.join("\r\n")}`,
  };
}
