import "dotenv/config";

process.env.TZ = process.env.TZ || "America/Bogota";
import { createHash } from "crypto";
import express, {
  Request,
  Response,
  NextFunction,
  ErrorRequestHandler,
} from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { mensajeValidacionAmigable } from "./utils/errorFormat";
import rutas from "./routes/Rutas";
import { prisma } from "./db/prisma";
import { avisarBaseDeDatos } from "./utils/avisoBaseDeDatos";
import { bootstrapNotificacionesSchema } from "./services/NotificacionService";
import { iniciarConciliacionPeriodica, iniciarPagoReconciler } from "./services/pagos/PagoReconciler";
import { iniciarTareasProgramadasModulos } from "./services/TareasProgramadasModulos";
import { ejecutarConciliacion, fechaUltimaConciliacion } from "./services/pagos/conciliacionInstance";
import { pagoService } from "./services/pagos/pagoServiceInstance";
import { factusWebhook } from "./services/pagos/factusWebhookInstance";
import { saludPagos } from "./services/pagos/saludPagosInstance";
import { verificarFuenteMarcaAgua } from "./utils/marca_agua_evidencia";
import { esOrigenPermitido, rutaSinCorsGlobal } from "./utils/origenesPermitidos";
// Efecto secundario: registra en pagoService los callbacks de dominio de
// pedidos (confirmar el pago, avisar, alertar). Debe importarse antes de que
// el worker de abajo empiece a procesar cobros.
import "./services/pagos/wiring";
import { registroDeAcceso } from "./middlewares/access-log.middleware";
import { authRequiredUnlessPublic } from "./middlewares/auth.middleware";
import { distributedRateLimit } from "./middlewares/rate-limit.middleware";
import {
  isTaskClosingRequest,
  taskClosingIpRateLimit,
} from "./middlewares/task-closing-rate-limit.middleware";
import { exigirVersionMinimaApp } from "./middlewares/version-app.middleware";
import { estadoRedis, getRedis } from "./services/RedisService";

if (!process.env.JWT_SECRET) {
  throw new Error("Falta JWT_SECRET en el archivo .env");
}

avisarBaseDeDatos();

const app = express();
app.set("trust proxy", 1);
// Webhook de Factus Pay: lo mandan siempre las mismas IPs de Factus (una
// entrega por pago), asi que no entra en el limite global por IP; el
// endpoint limita por su cuenta los intentos con llave invalida.
const RUTA_WEBHOOK_FACTUS = "/commerce/webhooks/factus-pay";
const esWebhookFactus = (req: Request) => req.path === RUTA_WEBHOOK_FACTUS;
// Subidas del plugin puente de WordPress: todas llegan desde la IP del
// servidor de la pagina web, asi que tienen su propio limite en la ruta
// (ver Commerce.ts) en lugar del global por IP y del de subidas.
const esSubidaArchivoWeb = (req: Request) =>
  req.method === "POST" && req.path === "/commerce/web/archivos";
// Plugin de pagos de la tienda (controlapp-factus-pay): igual que las subidas,
// todo llega desde la IP del servidor de WordPress; limite propio en Commerce.ts.
const esPluginPagosWoo = (req: Request) => req.path.startsWith("/commerce/pagos/woo/");
const rateLimitDigest = (...parts: string[]) =>
  createHash("sha256").update(parts.join("\u0000")).digest("hex");
const corsOptions = {
  origin: (origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) => {
    if (!origin || esOrigenPermitido(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error("Origen no permitido por CORS"));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  // X-Cliente-Cierre-Id: deduplica reenvios de cierres antes de recibir las
  // fotos. X-App-*: version de la app (la web tambien puede mandarlas).
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "If-None-Match",
    "X-Cliente-Cierre-Id",
    "X-App-Version",
    "X-App-Plataforma",
  ],
  // El visor de archivos de la app lee el nombre del archivo (expediente
  // laboral) desde Content-Disposition.
  exposedHeaders: ["Content-Disposition"],
};
const corsGlobal = cors(corsOptions);
app.use((req, res, next) => (rutaSinCorsGlobal(req.path) ? next() : corsGlobal(req, res, next)));
app.options(/.*/, corsGlobal);
app.use(helmet());
app.use(registroDeAcceso);
app.use(compression());
app.use((req, res, next) => {
  if (!isTaskClosingRequest(req)) {
    next();
    return;
  }
  taskClosingIpRateLimit(req, res, next);
});
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    skip: (req) =>
      isTaskClosingRequest(req) || esWebhookFactus(req) || esSubidaArchivoWeb(req) || esPluginPagosWoo(req),
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { ok: false, message: "Demasiadas solicitudes. Intenta nuevamente en unos minutos" },
  }),
);
// Guarda el cuerpo crudo (antes de parsear) para el webhook de
// WooCommerce: su firma HMAC se calcula sobre los bytes exactos que
// envio, no sobre el JSON re-serializado -que podria no ser identico
// byte a byte (orden de llaves, espacios, etc). El de Factus lo usa para
// el hash de auditoria de cada aviso.
const guardarRawBody = (req: Request, _res: Response, buf: Buffer) => {
  req.rawBody = buf;
};
// El aviso de Factus trae poco mas que el QR en base64: limite propio, mas
// bajo que el general (el parser global no vuelve a leer un cuerpo ya leido).
app.use(RUTA_WEBHOOK_FACTUS, express.json({ limit: "256kb", verify: guardarRawBody }));
app.use(express.json({ limit: "1mb", verify: guardarRawBody }));

const loginIpLimit = distributedRateLimit({
  name: "auth:login:ip",
  windowMs: 60_000,
  limit: 5,
  key: (req) => req.ip ?? "sin-ip",
});
const loginEmailLimit = distributedRateLimit({
  name: "auth:login:email",
  windowMs: 60_000,
  limit: 3,
  key: (req) => rateLimitDigest(String(req.body?.correo ?? "sin-correo").trim().toLowerCase()),
});
const passwordRecoveryLimit = distributedRateLimit({
  name: "auth:recuperacion",
  windowMs: 15 * 60_000,
  limit: 3,
  key: (req) =>
    rateLimitDigest(
      req.ip ?? "sin-ip",
      String(req.body?.correo ?? "sin-correo").trim().toLowerCase(),
    ),
});
// Renovacion de la sesion web: una por pestana cada ~15 min es lo normal.
const sessionRefreshLimit = distributedRateLimit({
  name: "auth:refresh:ip",
  windowMs: 60_000,
  limit: 30,
  key: (req) => req.ip ?? "sin-ip",
});
const publicCatalogLimit = distributedRateLimit({
  name: "commerce:catalogo",
  windowMs: 60_000,
  limit: 60,
  key: (req) => req.ip ?? "sin-ip",
});
// Tope de escrituras por usuario, sume las IPs que sume: una persona no
// hace cientos de cambios en minutos; un script o un agente con un token
// robado si. El cierre de tareas tiene su propio limite.
const userMutationLimit = distributedRateLimit({
  name: "mutaciones:usuario",
  windowMs: 15 * 60_000,
  limit: 300,
  key: (req) => req.user?.sub ?? req.ip ?? "sin-ip",
  message: "Has realizado demasiados cambios seguidos. Espera unos minutos e intenta de nuevo",
});
const uploadLimit = distributedRateLimit({
  name: "uploads",
  windowMs: 15 * 60_000,
  limit: 20,
  key: (req) => req.user?.sub ?? req.ip ?? "sin-ip",
});

app.use("/auth/login", loginIpLimit, loginEmailLimit);
app.use("/auth/recuperar-contrasena", passwordRecoveryLimit);
app.use("/auth/refresh", sessionRefreshLimit);
app.use("/auth/refresh-app", sessionRefreshLimit);
app.use("/commerce/catalogo", publicCatalogLimit);
app.set("json replacer", (_k: string, v: unknown) =>
  typeof v === "bigint" ? v.toString() : v,
);

/* --------------------------------- health -------------------------------- */
app.get("/", (_req: Request, res: Response) => {
  res.send("API viva");
});

app.get("/ping", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// Healthcheck de Railway: solo dice que el proceso responde (no toca la BD,
// para que un Postgres lento no tumbe despliegues).
app.get("/healthz", (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// Listo para atender: base de datos y, si esta configurado, Redis.
app.get("/readyz", async (_req: Request, res: Response) => {
  const [bd, redis] = await Promise.all([
    Promise.race([
      prisma.$queryRaw`SELECT 1`.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2_000)),
    ]).catch(() => false),
    estadoRedis(),
  ]);
  const ok = bd && redis !== "desconectado";
  res.status(ok ? 200 : 503).json({ ok, bd: bd ? "ok" : "error", redis });
});

/* -------------------------------- rutas ---------------------------------- */
app.use(exigirVersionMinimaApp);
app.use(authRequiredUnlessPublic);
app.use((req, res, next) => {
  if (!req.user || ["GET", "HEAD", "OPTIONS"].includes(req.method) || isTaskClosingRequest(req)) {
    next();
    return;
  }
  userMutationLimit(req, res, next);
});
app.use((req, res, next) => {
  if (!req.is("multipart/form-data") || isTaskClosingRequest(req) || esSubidaArchivoWeb(req)) {
    next();
    return;
  }
  uploadLimit(req, res, next);
});
app.use(rutas);

type ClientErrorPayload = {
  ok: false;
  message: string;
  error: string;
  code?: string;
  reason?: string;
  details?: unknown;
};

function fixMojibake(text: string) {
  const replacements: Array<[string, string]> = [
    ["á", "a"],
    ["é", "e"],
    ["í", "i"],
    ["ó", "o"],
    ["ú", "u"],
    ["ñ", "n"],
    ["ü", "u"],
    ["¿", ""],
    ["¡", ""],
    ["✅", ""],
    ["❌", ""],
    ["⚠", ""],
    ["…", "..."],
    ["–", "-"],
    ["—", "-"],
    ["“", '"'],
    ["”", '"'],
    ["‘", "'"],
    ["’", "'"],
  ];

  let out = text;
  const windows1252: Record<number, number> = {
    0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84,
    0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
    0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c,
    0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
    0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
    0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
    0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
  };
  for (let attempt = 0; attempt < 3 && /[ÃÂâ]/.test(out); attempt++) {
    const bytes: number[] = [];
    let encodable = true;
    for (const char of out) {
      const code = char.codePointAt(0)!;
      const byte = code <= 0xff ? code : windows1252[code];
      if (byte == null) {
        encodable = false;
        break;
      }
      bytes.push(byte);
    }
    if (!encodable) break;
    const repaired = Buffer.from(bytes).toString("utf8");
    if (repaired.includes("�") || repaired === out) break;
    out = repaired;
  }

  for (const [from, to] of replacements) {
    out = out.split(from).join(to);
  }

  return out.replace(/\s+/g, " ").trim();
}

function fixMojibakeDeep(value: unknown): unknown {
  if (typeof value === "string") return fixMojibake(value);
  if (Array.isArray(value)) return value.map(fixMojibakeDeep);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, fixMojibakeDeep(entry)]),
    );
  }
  return value;
}

function normalizeBusinessMessage(rawMessage: string) {
  const clean = fixMojibake(rawMessage);
  if (!clean) return { message: "" };

  if (clean === "USER_ALREADY_EXISTS") {
    return {
      code: clean,
      message:
        "Ya existe una cuenta con esa cédula. Puede estar asociada a otra empresa o sin conjunto asignado.",
    };
  }

  if (/^MAQUINARIA_OCUPADA_\d+$/i.test(clean)) {
    return {
      code: clean.toUpperCase(),
      message: "La maquinaria seleccionada ya esta ocupada en ese horario.",
    };
  }

  if (/^TAREAS_ABIERTAS_\d+$/i.test(clean)) {
    const count = Number(clean.match(/\d+/)?.[0] ?? "0");
    return {
      code: "TAREAS_ABIERTAS",
      message: `El operario tiene ${count} tarea(s) abierta(s). Cierralas antes de trasladarlo de conjunto.`,
      details: { tareasAbiertas: count },
    };
  }

  switch (clean.toUpperCase()) {
    case "EMAIL_YA_REGISTRADO":
      return {
        code: "EMAIL_YA_REGISTRADO",
        message: "Ya existe un usuario con ese correo.",
      };
    case "NO_ES_CORRECTIVA":
      return {
        code: "NO_ES_CORRECTIVA",
        message: "Solo aplica para tareas correctivas.",
      };
    case "MOTIVO_REQUERIDO":
      return {
        code: "MOTIVO_REQUERIDO",
        message: "Debes indicar un motivo para continuar.",
      };
    case "ACCION_REEMPLAZO_REQUERIDA":
      return {
        code: "ACCION_REEMPLAZO_REQUERIDA",
        message: "Debes elegir como reemplazar las tareas afectadas.",
      };
    case "REEMPLAZO_NO_VALIDO":
      return {
        code: "REEMPLAZO_NO_VALIDO",
        message: "La seleccion no permite realizar ese reemplazo.",
      };
    case "REEMPLAZO_SOLO_PREVENTIVA":
      return {
        code: "REEMPLAZO_SOLO_PREVENTIVA",
        message: "Solo se pueden reemplazar tareas preventivas.",
      };
    default:
      return { message: clean };
  }
}

function inferStatusFromMessage(message: string) {
  const normalized = message.toLowerCase();

  if (
    normalized.includes("no autenticado") ||
    normalized.includes("token requerido") ||
    normalized.includes("token invalido") ||
    normalized.includes("token expirado")
  ) {
    return 401;
  }

  if (normalized.includes("no autorizado")) {
    return 403;
  }

  if (
    normalized.includes("no encontrado") ||
    normalized.includes("no existe") ||
    normalized.includes("no registrada") ||
    normalized.includes("no registrado")
  ) {
    return 404;
  }

  if (
    normalized.includes("ya existe") ||
    normalized.includes("ya esta registrado") ||
    normalized.includes("ya se encuentra registrado")
  ) {
    return 409;
  }

  return 400;
}

function isSafeBusinessMessage(message: string) {
  const clean = message.trim();
  if (!clean) return false;

  const technicalPatterns = [
    /cannot\s+(read|set|convert|destructure)/i,
    /\bundefined\b/i,
    /\bnull\b/i,
    /\bprisma\b/i,
    /\bTypeError\b/i,
    /\bReferenceError\b/i,
    /\bSyntaxError\b/i,
    /\bRangeError\b/i,
    /\bENOENT\b/i,
    /\bECONN/i,
    /\bETIMEDOUT\b/i,
    /\bEADDR/i,
    /\bJWT_SECRET\b/i,
    /unexpected token/i,
    /\s+at\s+.+\(.+\)/i,
  ];

  return !technicalPatterns.some((pattern) => pattern.test(clean));
}

function sendError(
  res: Response,
  status: number,
  message: string,
  extra: { code?: string; details?: unknown } = {},
) {
  const payload: ClientErrorPayload = {
    ok: false,
    message,
    error: message,
    ...(extra.code ? { code: extra.code } : {}),
    ...(extra.details != null ? { details: extra.details } : {}),
  };

  res.status(status).json(payload);
}

/* ----------------------- middleware de error (tipado) --------------------- */
const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  console.error("[api-error]", {
    // Sin la query: puede traer llaves (p. ej. el webhook de Factus).
    ruta: `${req.method} ${req.originalUrl.split("?")[0]}`,
    name: err instanceof Error ? err.name : "Error",
    status: typeof err?.status === "number" ? err.status : undefined,
    code: typeof err?.code === "string" ? err.code : undefined,
    ...(process.env.NODE_ENV !== "production" && err instanceof Error
      ? { message: fixMojibake(err.message) }
      : {}),
  });

  if (
    err &&
    typeof err === "object" &&
    (err as any).ok === false &&
    typeof (err as any).message === "string"
  ) {
    const safePayload = fixMojibakeDeep(err) as Record<string, unknown>;
    const status =
      typeof (err as any).status === "number"
        ? Number((err as any).status)
        : inferStatusFromMessage(String((err as any).message));

    res.status(status).json({
      ...safePayload,
      message: fixMojibake(String((err as any).message)),
      error: fixMojibake(
        typeof (err as any).error === "string"
          ? (err as any).error
          : String((err as any).message),
      ),
    });
    return;
  }

  if (err instanceof ZodError || err?.name === "ZodError") {
    const issues = Array.isArray(err?.issues)
      ? err.issues
      : Array.isArray(err?.errors)
        ? err.errors
        : [];

    // El detalle tecnico queda solo en el log del servidor.
    console.error("[validacion] issues:", JSON.stringify(issues));

    const details = issues.map((issue: any) => ({
      field:
        Array.isArray(issue?.path) && issue.path.length > 0
          ? issue.path.join(".")
          : undefined,
      message: fixMojibake(mensajeValidacionAmigable(issue ?? {})),
    }));

    const primaryMessage =
      details.length === 1 && details[0].field
        ? `${details[0].message} (campo: ${details[0].field})`
        : details.length === 1
          ? details[0].message
          : "Revisa la informacion ingresada.";

    sendError(res, 400, primaryMessage, {
      code: "VALIDATION_ERROR",
      details,
    });
    return;
  }

  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      // Cada middleware de subida responde con su propio tope (ver
      // conTopeDeTamano); esto queda para una subida que no lo haga.
      sendError(res, 413, "El archivo supera el tamaño máximo permitido.", {
        code: err.code,
      });
      return;
    }

    sendError(res, 400, "No se pudo procesar el archivo enviado.", {
      code: err.code,
    });
    return;
  }

  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002"
  ) {
    const target = Array.isArray((err.meta as any)?.target)
      ? (err.meta as any).target.join(",")
      : String((err.meta as any)?.target ?? "");

    if (target.includes("Conjunto") || target.includes("nit")) {
      sendError(res, 409, "Ya existe un conjunto con ese NIT.", {
        code: err.code,
      });
      return;
    }

    sendError(res, 409, "El registro ya existe y debe ser unico.", {
      code: err.code,
    });
    return;
  }

  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2003"
  ) {
    const constraint = String((err.meta as any)?.constraint ?? "");

    if (constraint.includes("Tarea_ubicacionId_fkey")) {
      sendError(
        res,
        400,
        "No se pudo actualizar el conjunto porque hay tareas asociadas a ubicaciones existentes. Evita eliminar ubicaciones con tareas historicas.",
        { code: err.code },
      );
      return;
    }

    sendError(
      res,
      400,
      "No se pudo completar la operacion porque existen datos relacionados que lo impiden.",
      { code: err.code },
    );
    return;
  }

  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2025"
  ) {
    const cause = String((err.meta as any)?.cause ?? "").toLowerCase();

    if (cause.includes("supervisor")) {
      sendError(
        res,
        400,
        "No se pudo completar la operacion porque el supervisor seleccionado no existe. Actualiza la lista e intentalo nuevamente.",
        { code: err.code },
      );
      return;
    }

    sendError(
      res,
      400,
      "No se pudo completar la operacion porque faltan datos relacionados o ya no existen.",
      { code: err.code },
    );
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    sendError(
      res,
      500,
      "Ocurrio un error tecnico al procesar la solicitud. Si el problema continua, por favor contacta al area de TI.",
      { code: err.code },
    );
    return;
  }

  const rawStatus = typeof err?.status === "number" ? err.status : undefined;
  const normalized = normalizeBusinessMessage(String(err?.message ?? ""));
  // Codigo de negocio puesto por el servicio (p. ej. TAREA_YA_CERRADA,
  // RENOVACION_EN_CURSO): la app lo usa para decidir sin leer el mensaje.
  const codigoDelServicio =
    typeof err?.code === "string" && /^[A-Z][A-Z0-9_]{2,60}$/.test(err.code)
      ? err.code
      : undefined;

  if (rawStatus != null) {
    if (rawStatus >= 500 && !isSafeBusinessMessage(normalized.message)) {
      sendError(
        res,
        rawStatus,
        "Ocurrio un error inesperado. Si el problema continua, por favor contacta al area de TI.",
      );
      return;
    }

    sendError(
      res,
      rawStatus,
      normalized.message || "No se pudo completar la solicitud.",
      { code: normalized.code ?? codigoDelServicio, details: normalized.details },
    );
    return;
  }

  if (normalized.message && isSafeBusinessMessage(normalized.message)) {
    sendError(
      res,
      inferStatusFromMessage(normalized.message),
      normalized.message,
      { code: normalized.code },
    );
    return;
  }

  sendError(
    res,
    500,
    "Ocurrio un error inesperado. Si el problema continua, por favor contacta al area de TI.",
  );
};

app.use(errorHandler);

/* ------------------------------- levantar server -------------------------- */
// En local escucha en el 4000 (el 3000 suele estar ocupado en el PC de
// desarrollo); en Railway siempre llega PORT.
const PORT = Number(process.env.PORT) || 4000;
const HOST = process.env.HOST || "0.0.0.0";
(async () => {
  try {
    await bootstrapNotificacionesSchema(prisma);
    console.log("Notificaciones inicializadas");
  } catch (e) {
    console.error("No se pudo inicializar tabla de notificaciones:", e);
  }

  verificarFuenteMarcaAgua();

  // Conecta a Redis desde el arranque (si esta configurado) para que el log
  // diga de una vez si el caché quedó distribuido o en memoria.
  getRedis();

  if (process.env.NODE_ENV === "production" && !String(process.env.REDIS_URL ?? "").trim()) {
    // Sin Redis cada replica tiene su propio cache: el logout de un token y los
    // limites de tasa no se comparten y se pierden al reiniciar. Cerrar todas
    // las sesiones sigue funcionando (versionSesion vive en la BD).
    console.warn(
      "[seguridad] REDIS_URL no esta configurada en produccion: la revocacion de tokens y los limites de tasa quedan locales a este proceso.",
    );
  }

  // Verifica en segundo plano los cobros pendientes y retoma los avisos del
  // webhook de Factus que quedaron sin procesar (ver docs/pagos-factus.md).
  // Confirmadores por canal se registran en services/pagos/wiring.ts.
  const detenerWorker = iniciarPagoReconciler(pagoService, {
    barrerWebhooks: () => factusWebhook.barrerPendientes(),
    evaluarSalud: () => saludPagos.evaluarSiToca(),
  });
  const detenerConciliacion = iniciarConciliacionPeriodica({
    ejecutar: ejecutarConciliacion,
    ultima: fechaUltimaConciliacion,
  });
  const detenerPagos = () => {
    detenerWorker();
    detenerConciliacion();
  };

  // Avisos periódicos de los módulos Piscinas y Comercial (vencimientos,
  // seguimiento comercial, mediciones pendientes). Ver TareasProgramadasModulos.
  iniciarTareasProgramadasModulos(prisma);

  app.listen(PORT, HOST, () => {
    console.log(`API escuchando en http://${HOST}:${PORT}`);
  });

  process.on("SIGINT", async () => {
    detenerPagos();
    await prisma.$disconnect();
    process.exit(0);
  });
  process.on("SIGTERM", async () => {
    detenerPagos();
    await prisma.$disconnect();
    process.exit(0);
  });
})();
