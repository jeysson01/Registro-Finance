import { z } from "zod";
import { normalizarBanco, ORIGENES } from "@/lib/constants";

export const VOUCHER_SYSTEM_PROMPT = `Eres un extractor de comprobantes de pago peruanos. Recibes la captura de pantalla de un voucher de: Yape, Plin, BCP, BBVA, Scotiabank, Banco Falabella, Agora/SIP o Interbank. Devuelve SOLO un objeto JSON válido (sin texto extra ni markdown) con estas claves:
{ "banco": string, "monto": number, "moneda": "PEN"|"USD", "fecha": "YYYY-MM-DD", "hora": "HH:mm:ss", "numero_operacion": string, "destinatario": string, "remitente": string, "detalle": string, "estado": "exitoso"|"fallido", "tipo": "gasto"|"ingreso", "confianza": number entre 0 y 1, "categoria_sugerida": "Gastos fijos"|"Fondo emergencia"|"Caprichos"|null }

Reglas:
- banco: la app o banco que emitió el voucher ("Yape", "BCP", "BBVA", "Scotiabank", "Falabella", "SIP" o "Interbank"). Si es un Plin hecho desde la app de un banco, usa ese banco.
- monto: número decimal sin símbolo (S/ 25.50 -> 25.5). Usa el monto principal transferido o pagado, no comisiones ni saldos.
- fecha y hora: conviértelas a ISO. Si el año no aparece, usa el año actual de Lima. Los meses en español abreviados (set, oct, nov, dic) son válidos.
- numero_operacion: código de operación, de transacción o de constancia. En Yape es el "Nro. de operación".
- destinatario: quien RECIBE el dinero (o el comercio). remitente: quien ENVÍA.
- tipo: "gasto" si el usuario pagó o envió dinero; "ingreso" si dice "Te yapeó", "Recibiste", "Te plineó" o es un abono recibido.
- estado: "fallido" si dice rechazado, fallida, no se pudo o error; si no, "exitoso".
- detalle: mensaje, concepto o motivo si existe.
- Si un campo no es legible usa null. No inventes datos. Si la imagen no es un comprobante de pago, devuelve monto null y confianza 0.
- categoria_sugerida según destinatario y detalle (alquiler, luz, agua, internet, servicios -> "Gastos fijos"; salud, emergencias -> "Fondo emergencia"; comida fuera, ocio, compras -> "Caprichos"); si dudas, null.`;

const emptyToNull = (value: unknown) => {
  if (value === "" || value === undefined) return null;
  return value;
};

const nullableString = z.preprocess(emptyToNull, z.string().trim().nullable());

const nullableNumber = z.preprocess((value) => {
  if (value === "" || value === undefined || value === null) return null;
  if (typeof value === "string") {
    const cleaned = value.replace(/[^\d,.-]/g, "").replace(/\.(?=.*\.)/g, "").replace(",", ".");
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : value;
  }
  return value;
}, z.number().nullable());

const nullableFecha = z.preprocess((value) => {
  if (value === "" || value === undefined || value === null) return null;
  if (typeof value !== "string") return value;
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const latam = value.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  if (latam) {
    const dd = latam[1].padStart(2, "0");
    const mm = latam[2].padStart(2, "0");
    return `${latam[3]}-${mm}-${dd}`;
  }
  return value;
}, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable());

const nullableHora = z.preprocess((value) => {
  if (value === "" || value === undefined || value === null) return null;
  if (typeof value !== "string") return value;
  const m = value.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return value;
  return `${m[1].padStart(2, "0")}:${m[2]}:${(m[3] ?? "00").padStart(2, "0")}`;
}, z.string().regex(/^\d{2}:\d{2}:\d{2}$/).nullable());

export const voucherSchema = z.object({
  banco: z.preprocess((value) => {
    if (value === "" || value === undefined || value === null) return null;
    if (typeof value !== "string") return value;
    return normalizarBanco(value);
  }, z.enum(ORIGENES).nullable()),
  monto: nullableNumber,
  moneda: z.preprocess(
    (value) => {
      if (value === "" || value === undefined || value === null) return null;
      if (typeof value !== "string") return value;
      const up = value.toUpperCase();
      if (up.includes("USD") || up.includes("DOL")) return "USD";
      if (up.includes("PEN") || up.includes("SOL") || up === "S/") return "PEN";
      return up;
    },
    z.enum(["PEN", "USD"]).nullable()
  ),
  fecha: nullableFecha,
  hora: nullableHora,
  numero_operacion: nullableString,
  destinatario: nullableString,
  remitente: nullableString,
  detalle: nullableString,
  estado: z.preprocess(
    (value) => {
      if (value === "" || value === undefined || value === null) return null;
      if (typeof value !== "string") return value;
      const v = value.toLowerCase();
      if (["exitoso", "exitosa", "ok", "completado", "completada", "aprobado"].includes(v)) return "exitoso";
      if (["fallido", "fallida", "rechazado", "error", "anulado"].includes(v)) return "fallido";
      return v;
    },
    z.enum(["exitoso", "fallido"]).nullable()
  ),
  tipo: z.preprocess(
    (value) => {
      if (value === "" || value === undefined || value === null) return "gasto";
      if (typeof value !== "string") return value;
      const v = value.toLowerCase();
      if (v.includes("ingreso") || v.includes("recib")) return "ingreso";
      return "gasto";
    },
    z.enum(["gasto", "ingreso"])
  ),
  confianza: z.preprocess((value) => {
    if (value === "" || value === undefined || value === null) return null;
    const n = typeof value === "string" ? Number(value) : value;
    return n;
  }, z.number().min(0).max(1).nullable()),
  categoria_sugerida: z.preprocess((value) => {
    if (!value || typeof value !== "string") return null;
    if (value === "Gastos fijos" || value === "Fondo emergencia" || value === "Caprichos") return value;
    return null;
  }, z.enum(["Gastos fijos", "Fondo emergencia", "Caprichos"]).nullable()),
});

export type Voucher = z.infer<typeof voucherSchema>;

export function extractJsonObject(text: string) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced?.[1] ?? text;
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("El modelo no devolvió JSON");
  }
  return JSON.parse(source.slice(start, end + 1)) as unknown;
}

export function parseVoucher(input: unknown) {
  return voucherSchema.parse(input);
}

export function safeParseVoucher(input: unknown) {
  return voucherSchema.safeParse(input);
}

export function necesitaRevision(voucher: Voucher) {
  const confianza = voucher.confianza ?? 0;
  return confianza < 0.7 || voucher.monto == null || voucher.fecha == null;
}
