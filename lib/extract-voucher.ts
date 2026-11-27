import { VOUCHER_SYSTEM_PROMPT, extractJsonObject, safeParseVoucher, type Voucher } from "@/lib/voucher-schema";

export type ExtractionResult = {
  voucher: Voucher | null;
  raw: string;
  source: "gemini" | "anthropic" | "tesseract" | "none";
  error?: string;
};

const GEMINI_TIMEOUT_MS = 25_000;

function ahoraLimaTexto() {
  return new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    dateStyle: "full",
    timeStyle: "short",
  }).format(new Date());
}

async function fetchConTimeout(url: string, init: RequestInit, ms: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`El proveedor de IA no respondió en ${ms / 1000}s`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function extractVoucher(file: { bytes: Buffer; mime: string }): Promise<ExtractionResult> {
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const errores: string[] = [];

  if (geminiKey) {
    try {
      const voucher = await extractWithGemini(file, geminiKey);
      return { voucher, raw: JSON.stringify(voucher), source: "gemini" };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Gemini falló";
      console.error("[extract-voucher] gemini:", message);
      errores.push(message);
    }
  }

  if (anthropicKey) {
    try {
      const voucher = await extractWithAnthropic(file, anthropicKey);
      return { voucher, raw: JSON.stringify(voucher), source: "anthropic" };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Anthropic falló";
      console.error("[extract-voucher] anthropic:", message);
      errores.push(message);
    }
  }

  // Tesseract NO corre bien en Vercel (descarga WASM + idioma y excede el tiempo).
  // Solo se usa si lo activas explícitamente, p. ej. en local: ENABLE_OCR_FALLBACK=1
  if (process.env.ENABLE_OCR_FALLBACK === "1") {
    const fallback = await extractWithTesseract(file.bytes);
    if (fallback.voucher) return { ...fallback, error: errores.join(" | ") || undefined };
    errores.push(fallback.error ?? "OCR no disponible");
  }

  if (!geminiKey && !anthropicKey) {
    errores.push("Falta GEMINI_API_KEY en las variables de entorno");
  }
  return { voucher: null, raw: "", source: "none", error: errores.join(" | ") };
}

async function extractWithGemini(file: { bytes: Buffer; mime: string }, apiKey: string): Promise<Voucher> {
  const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const mime = file.mime === "image/jpg" ? "image/jpeg" : file.mime;

  const body = JSON.stringify({
    systemInstruction: {
      parts: [{ text: `${VOUCHER_SYSTEM_PROMPT}\n\nFecha y hora actual en Lima: ${ahoraLimaTexto()}.` }],
    },
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: mime, data: file.bytes.toString("base64") } },
          { text: "Extrae el comprobante. Responde solo con el JSON." },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      maxOutputTokens: 1024,
    },
  });

  // Hasta 2 intentos (429 / 5xx son frecuentes en el plan gratuito)
  let ultimoError = "";
  for (let intento = 0; intento < 2; intento++) {
    const response = await fetchConTimeout(
      url,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body,
      },
      GEMINI_TIMEOUT_MS
    );

    if (response.ok) {
      const payload = (await response.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
        promptFeedback?: { blockReason?: string };
      };
      const text =
        payload.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? "")
          .join("")
          .trim() ?? "";
      if (!text) {
        throw new Error(
          `Gemini no devolvió texto (${payload.promptFeedback?.blockReason ?? payload.candidates?.[0]?.finishReason ?? "vacío"})`
        );
      }
      const parsed = safeParseVoucher(extractJsonObject(text));
      if (!parsed.success) {
        throw new Error(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
      }
      return parsed.data;
    }

    const errText = await response.text();
    ultimoError = `Gemini ${response.status}: ${errText.slice(0, 300)}`;
    const reintentable = response.status === 429 || response.status >= 500;
    if (!reintentable || intento === 1) break;
    await new Promise((r) => setTimeout(r, 1200));
  }
  throw new Error(ultimoError);
}

const MEDIA: Record<string, "image/jpeg" | "image/png" | "image/gif" | "image/webp"> = {
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/png": "image/png",
  "image/gif": "image/gif",
  "image/webp": "image/webp",
};

async function extractWithAnthropic(file: { bytes: Buffer; mime: string }, apiKey: string): Promise<Voucher> {
  const media = MEDIA[file.mime] ?? "image/jpeg";
  const model = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-5";
  const response = await fetchConTimeout(
    "https://api.anthropic.com/v1/messages",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 800,
        system: `${VOUCHER_SYSTEM_PROMPT}\n\nFecha y hora actual en Lima: ${ahoraLimaTexto()}.`,
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: media, data: file.bytes.toString("base64") } },
              { type: "text", text: "Extrae el comprobante. Responde solo con el JSON." },
            ],
          },
        ],
      }),
    },
    25_000
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Anthropic ${response.status}: ${body.slice(0, 300)}`);
  }

  const payload = (await response.json()) as { content?: { type: string; text?: string }[] };
  const text = payload.content?.find((c) => c.type === "text")?.text ?? "";
  const parsed = safeParseVoucher(extractJsonObject(text));
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((i) => i.message).join("; "));
  }
  return parsed.data;
}

async function extractWithTesseract(bytes: Buffer): Promise<ExtractionResult> {
  try {
    const { createWorker } = await import("tesseract.js");
    const worker = await createWorker("spa");
    const { data } = await worker.recognize(bytes);
    await worker.terminate();
    const text = data.text ?? "";
    const voucher = voucherFromOcr(text);
    const parsed = safeParseVoucher(voucher);
    if (!parsed.success) return { voucher: null, raw: text, source: "tesseract", error: "OCR ilegible" };
    return { voucher: parsed.data, raw: text, source: "tesseract" };
  } catch (error) {
    return {
      voucher: null,
      raw: "",
      source: "tesseract",
      error: error instanceof Error ? error.message : "OCR no disponible",
    };
  }
}

export function voucherFromOcr(text: string): unknown {
  const montoMatch = text.match(/(?:s\/?\.?|pen|soles)\s*([0-9]+[.,][0-9]{2})/i) ?? text.match(/([0-9]+[.,][0-9]{2})/);
  const fecha = text.match(/(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})/) ?? text.match(/(\d{4}-\d{2}-\d{2})/);
  const hora = text.match(/(\d{1,2}:\d{2}(?::\d{2})?)/);
  const operacion = text.match(/(?:operaci[oó]n|nro\.?|n[uú]mero)\s*[:#]?\s*([A-Z0-9-]{4,})/i);
  const lower = text.toLowerCase();
  let banco: string | null = null;
  for (const name of ["Yape", "Plin", "BCP", "BBVA", "Scotiabank", "Interbank", "Falabella", "Agora"]) {
    if (lower.includes(name.toLowerCase())) {
      banco = name;
      break;
    }
  }
  const fallido = /rechaz|fallid|no se pudo|anulad/.test(lower);
  const ingreso = /te yape[oó]|recibiste|abono recibido|te pline/.test(lower);
  return {
    banco,
    monto: montoMatch ? montoMatch[1] : null,
    moneda: /usd|d[oó]lar/.test(lower) ? "USD" : "PEN",
    fecha: fecha ? fecha[1] : null,
    hora: hora ? hora[1] : null,
    numero_operacion: operacion ? operacion[1] : null,
    destinatario: null,
    remitente: null,
    detalle: null,
    estado: fallido ? "fallido" : montoMatch ? "exitoso" : null,
    tipo: ingreso ? "ingreso" : "gasto",
    confianza: montoMatch && fecha ? 0.55 : 0.3,
    categoria_sugerida: null,
  };
}
