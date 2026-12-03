-- Módulo 02: Cotizaciones y órdenes de servicio (docs/comercial.md).
-- Solo agrega tablas y tipos nuevos; ninguna tabla existente cambia.

-- CreateEnum
CREATE TYPE "ModoAiu" AS ENUM ('NO_APLICA', 'ADICIONADO', 'INCLUIDO');

-- CreateEnum
CREATE TYPE "BaseIva" AS ENUM ('NINGUNA', 'AIU', 'UTILIDAD', 'SUBTOTAL', 'SUBTOTAL_AIU');

-- CreateEnum
CREATE TYPE "OrigenSolicitudCotizacion" AS ENUM ('ADMINISTRACION', 'NOVEDAD', 'INSPECCION', 'RESIDENTE', 'PARTICULAR', 'CORRECTIVO', 'TRABAJADOR', 'OPORTUNIDAD', 'PISCINA', 'OTRO');

-- CreateEnum
CREATE TYPE "EstadoSolicitudCotizacion" AS ENUM ('NUEVA', 'EN_COTIZACION', 'COTIZADA', 'DESCARTADA');

-- CreateEnum
CREATE TYPE "EstadoCotizacion" AS ENUM ('BORRADOR', 'EN_REVISION', 'AUTORIZADA', 'ENVIADA', 'APROBADA', 'RECHAZADA', 'REQUIERE_MODIFICACION', 'ANULADA');

-- CreateEnum
CREATE TYPE "EstadoVersionCotizacion" AS ENUM ('BORRADOR', 'EMITIDA', 'REEMPLAZADA', 'APROBADA', 'RECHAZADA', 'ANULADA');

-- CreateEnum
CREATE TYPE "CategoriaCostoCotizacion" AS ENUM ('MANO_OBRA', 'MATERIALES', 'HERRAMIENTAS', 'EQUIPOS', 'TRANSPORTE', 'PROVEEDORES', 'SUBCONTRATISTAS', 'OTROS_DIRECTOS', 'INDIRECTOS');

-- CreateEnum
CREATE TYPE "CanalEnvioCotizacion" AS ENUM ('CORREO', 'WHATSAPP', 'ENLACE', 'PRESENCIAL', 'OTRO');

-- CreateEnum
CREATE TYPE "DecisionCliente" AS ENUM ('APROBADA', 'RECHAZADA', 'MODIFICACION_SOLICITADA');

-- CreateEnum
CREATE TYPE "EstadoOrdenServicio" AS ENUM ('BORRADOR', 'PENDIENTE_PROGRAMACION', 'PROGRAMADA', 'PENDIENTE_MATERIALES', 'CONFIRMADA', 'EN_EJECUCION', 'SUSPENDIDA', 'PENDIENTE_VERIFICACION', 'EJECUTADA', 'ENTREGADA', 'CERRADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "TipoRecursoOrden" AS ENUM ('MATERIAL', 'HERRAMIENTA', 'EQUIPO', 'EPP', 'SERVICIO_PROVEEDOR', 'SUBCONTRATO');

-- CreateEnum
CREATE TYPE "EstadoRecursoOrden" AS ENUM ('REQUERIDO', 'RESERVADO', 'ENTREGADO', 'DEVUELTO', 'CONSUMIDO', 'FALTANTE', 'CANCELADO');

-- CreateEnum
CREATE TYPE "EstadoSolicitudFacturacion" AS ENUM ('PENDIENTE', 'EN_PROCESO', 'FACTURADA', 'ANULADA');

-- CreateTable
CREATE TABLE "LineaNegocio" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "colorPrincipal" TEXT,
    "colorAcento" TEXT,
    "logoBytes" BYTEA,
    "logoMimeType" TEXT,
    "vigenciaDias" INTEGER NOT NULL DEFAULT 15,
    "condicionesPorDefecto" TEXT,
    "requiereAutorizacionInterna" BOOLEAN NOT NULL DEFAULT false,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LineaNegocio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TratamientoTributario" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT,
    "modoAiu" "ModoAiu" NOT NULL,
    "administracionPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "imprevistosPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "utilidadPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "baseIva" "BaseIva" NOT NULL,
    "tarifaIvaPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "notaContable" TEXT,
    "validadoPorId" TEXT,
    "validadoEn" TIMESTAMP(3),
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TratamientoTributario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConceptoCatalogo" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "lineaId" INTEGER,
    "codigo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT,
    "unidad" TEXT NOT NULL,
    "precioReferencia" DECIMAL(14,2) NOT NULL,
    "costoReferencia" DECIMAL(14,2),
    "tratamientoId" INTEGER,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConceptoCatalogo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SolicitudCotizacion" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "clienteId" INTEGER NOT NULL,
    "lineaCodigo" TEXT,
    "origen" "OrigenSolicitudCotizacion" NOT NULL,
    "origenId" INTEGER,
    "novedadId" INTEGER,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "solicitante" TEXT NOT NULL,
    "descripcion" TEXT NOT NULL,
    "ubicacion" TEXT,
    "evidencias" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "prioridad" INTEGER NOT NULL DEFAULT 2,
    "responsableId" TEXT,
    "estado" "EstadoSolicitudCotizacion" NOT NULL DEFAULT 'NUEVA',
    "motivoDescarte" TEXT,
    "creadoPorId" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SolicitudCotizacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Cotizacion" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "lineaId" INTEGER NOT NULL,
    "codigo" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "anio" INTEGER NOT NULL,
    "clienteId" INTEGER NOT NULL,
    "solicitudId" INTEGER,
    "estado" "EstadoCotizacion" NOT NULL DEFAULT 'BORRADOR',
    "versionActual" INTEGER NOT NULL DEFAULT 1,
    "responsableId" TEXT NOT NULL,
    "duplicadaDeId" INTEGER,
    "anuladaMotivo" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "creadoPorId" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Cotizacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CotizacionVersion" (
    "id" SERIAL NOT NULL,
    "cotizacionId" INTEGER NOT NULL,
    "numero" INTEGER NOT NULL,
    "estado" "EstadoVersionCotizacion" NOT NULL DEFAULT 'BORRADOR',
    "fechaEmision" TIMESTAMP(3),
    "fechaVencimiento" TIMESTAMP(3),
    "vigenciaDias" INTEGER NOT NULL DEFAULT 15,
    "titulo" TEXT NOT NULL,
    "objeto" TEXT,
    "alcance" TEXT,
    "condiciones" TEXT,
    "inclusiones" TEXT,
    "exclusiones" TEXT,
    "formaPago" TEXT,
    "tiempoEjecucion" TEXT,
    "garantia" TEXT,
    "observaciones" TEXT,
    "clienteSnapshot" JSONB,
    "subtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "descuentos" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "aiu" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "baseGravable" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "iva" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalesJson" JSONB,
    "motivoCambio" TEXT,
    "adjuntos" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "pdfBytes" BYTEA,
    "pdfSha256" TEXT,
    "creadaPorId" TEXT NOT NULL,
    "emitidaPorId" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CotizacionVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CotizacionItem" (
    "id" SERIAL NOT NULL,
    "versionId" INTEGER NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "conceptoId" INTEGER,
    "descripcion" TEXT NOT NULL,
    "unidad" TEXT NOT NULL,
    "cantidad" DECIMAL(14,4) NOT NULL,
    "precioUnitario" DECIMAL(14,2) NOT NULL,
    "descuento" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "tratamientoId" INTEGER,
    "tratamientoSnapshot" JSONB NOT NULL,
    "base" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "aiu" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "baseGravable" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "iva" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,

    CONSTRAINT "CotizacionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CotizacionCosto" (
    "id" SERIAL NOT NULL,
    "versionId" INTEGER NOT NULL,
    "categoria" "CategoriaCostoCotizacion" NOT NULL,
    "descripcion" TEXT NOT NULL,
    "cantidad" DECIMAL(14,4) NOT NULL,
    "costoUnitario" DECIMAL(14,2) NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "proveedorId" INTEGER,

    CONSTRAINT "CotizacionCosto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CotizacionEnvio" (
    "id" SERIAL NOT NULL,
    "versionId" INTEGER NOT NULL,
    "canal" "CanalEnvioCotizacion" NOT NULL,
    "destinatario" TEXT NOT NULL,
    "tipoRegistro" TEXT NOT NULL DEFAULT 'MANUAL',
    "estadoEntrega" TEXT NOT NULL DEFAULT 'REGISTRADO',
    "evidencias" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "observaciones" TEXT,
    "usuarioId" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CotizacionEnvio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CotizacionDecision" (
    "id" SERIAL NOT NULL,
    "versionId" INTEGER NOT NULL,
    "decision" "DecisionCliente" NOT NULL,
    "canal" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "identificacion" TEXT,
    "cargo" TEXT,
    "medio" TEXT NOT NULL,
    "soporteReferencia" TEXT,
    "evidencias" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "observaciones" TEXT,
    "registradaPorId" TEXT,
    "enlaceId" INTEGER,
    "ip" TEXT,
    "userAgent" TEXT,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CotizacionDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CotizacionEnlace" (
    "id" SERIAL NOT NULL,
    "versionId" INTEGER NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiraEn" TIMESTAMP(3) NOT NULL,
    "revocadoEn" TIMESTAMP(3),
    "creadoPorId" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ultimoAcceso" TIMESTAMP(3),
    "accesos" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CotizacionEnlace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrdenServicio" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "lineaId" INTEGER NOT NULL,
    "codigo" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "anio" INTEGER NOT NULL,
    "cotizacionId" INTEGER NOT NULL,
    "versionAprobadaId" INTEGER NOT NULL,
    "clienteId" INTEGER NOT NULL,
    "conjuntoId" TEXT NOT NULL,
    "ubicacionId" INTEGER,
    "elementoId" INTEGER,
    "direccionServicio" TEXT,
    "estado" "EstadoOrdenServicio" NOT NULL DEFAULT 'BORRADOR',
    "alcanceSnapshot" JSONB NOT NULL,
    "fechaInicio" TIMESTAMP(3),
    "fechaFin" TIMESTAMP(3),
    "operariosIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "responsableOperarioId" TEXT,
    "supervisorId" TEXT,
    "instruccionesSeguridad" TEXT,
    "evidenciasRequeridas" TEXT,
    "instruccionesAcceso" TEXT,
    "observaciones" TEXT,
    "emitidaEn" TIMESTAMP(3),
    "cerradaEn" TIMESTAMP(3),
    "canceladaMotivo" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "creadoPorId" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrdenServicio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrdenServicioActividad" (
    "id" SERIAL NOT NULL,
    "ordenId" INTEGER NOT NULL,
    "posicion" INTEGER NOT NULL DEFAULT 0,
    "descripcion" TEXT NOT NULL,
    "fechaInicio" TIMESTAMP(3) NOT NULL,
    "fechaFin" TIMESTAMP(3) NOT NULL,
    "duracionMinutos" INTEGER NOT NULL,
    "tareaId" INTEGER,
    "estado" TEXT NOT NULL DEFAULT 'PLANEADA',

    CONSTRAINT "OrdenServicioActividad_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrdenServicioRecurso" (
    "id" SERIAL NOT NULL,
    "ordenId" INTEGER NOT NULL,
    "tipo" "TipoRecursoOrden" NOT NULL,
    "descripcion" TEXT NOT NULL,
    "insumoId" INTEGER,
    "herramientaId" INTEGER,
    "cantidad" DECIMAL(14,4) NOT NULL,
    "unidad" TEXT NOT NULL,
    "costoEstimado" DECIMAL(14,2),
    "costoReal" DECIMAL(14,2),
    "proveedorId" INTEGER,
    "estado" "EstadoRecursoOrden" NOT NULL DEFAULT 'REQUERIDO',
    "responsableId" TEXT,
    "fechaRequerida" TIMESTAMP(3),
    "observaciones" TEXT,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrdenServicioRecurso_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrdenServicioEvento" (
    "id" SERIAL NOT NULL,
    "ordenId" INTEGER NOT NULL,
    "tipo" TEXT NOT NULL,
    "motivo" TEXT,
    "antesJson" JSONB,
    "despuesJson" JSONB,
    "notificadoCliente" BOOLEAN NOT NULL DEFAULT false,
    "evidencias" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "actorId" TEXT NOT NULL,
    "actorRol" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrdenServicioEvento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrdenServicioEntrega" (
    "id" SERIAL NOT NULL,
    "ordenId" INTEGER NOT NULL,
    "conceptoSupervision" TEXT NOT NULL,
    "verificadoPorId" TEXT NOT NULL,
    "verificadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "aceptadaPorCliente" BOOLEAN NOT NULL DEFAULT false,
    "nombreRecibe" TEXT,
    "medioAceptacion" TEXT,
    "aceptadaEn" TIMESTAMP(3),
    "evidencias" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "observaciones" TEXT,
    "actaPdfBytes" BYTEA,

    CONSTRAINT "OrdenServicioEntrega_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SolicitudFacturacion" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "ordenId" INTEGER NOT NULL,
    "estado" "EstadoSolicitudFacturacion" NOT NULL DEFAULT 'PENDIENTE',
    "valor" DECIMAL(14,2) NOT NULL,
    "numeroFacturaExterna" TEXT,
    "sistemaExterno" TEXT,
    "fechaFactura" TIMESTAMP(3),
    "solicitadaPorId" TEXT NOT NULL,
    "observaciones" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SolicitudFacturacion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LineaNegocio_empresaId_codigo_key" ON "LineaNegocio"("empresaId", "codigo");

-- CreateIndex
CREATE UNIQUE INDEX "TratamientoTributario_empresaId_codigo_key" ON "TratamientoTributario"("empresaId", "codigo");

-- CreateIndex
CREATE UNIQUE INDEX "ConceptoCatalogo_empresaId_codigo_key" ON "ConceptoCatalogo"("empresaId", "codigo");

-- CreateIndex
CREATE INDEX "SolicitudCotizacion_empresaId_estado_idx" ON "SolicitudCotizacion"("empresaId", "estado");

-- CreateIndex
CREATE INDEX "SolicitudCotizacion_novedadId_idx" ON "SolicitudCotizacion"("novedadId");

-- CreateIndex
CREATE INDEX "Cotizacion_empresaId_estado_idx" ON "Cotizacion"("empresaId", "estado");

-- CreateIndex
CREATE INDEX "Cotizacion_clienteId_idx" ON "Cotizacion"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "Cotizacion_empresaId_codigo_key" ON "Cotizacion"("empresaId", "codigo");

-- CreateIndex
CREATE UNIQUE INDEX "CotizacionVersion_cotizacionId_numero_key" ON "CotizacionVersion"("cotizacionId", "numero");

-- CreateIndex
CREATE INDEX "CotizacionItem_versionId_idx" ON "CotizacionItem"("versionId");

-- CreateIndex
CREATE INDEX "CotizacionCosto_versionId_idx" ON "CotizacionCosto"("versionId");

-- CreateIndex
CREATE INDEX "CotizacionEnvio_versionId_idx" ON "CotizacionEnvio"("versionId");

-- CreateIndex
CREATE UNIQUE INDEX "CotizacionDecision_versionId_key" ON "CotizacionDecision"("versionId");

-- CreateIndex
CREATE UNIQUE INDEX "CotizacionEnlace_tokenHash_key" ON "CotizacionEnlace"("tokenHash");

-- CreateIndex
CREATE INDEX "CotizacionEnlace_versionId_idx" ON "CotizacionEnlace"("versionId");

-- CreateIndex
CREATE UNIQUE INDEX "OrdenServicio_cotizacionId_key" ON "OrdenServicio"("cotizacionId");

-- CreateIndex
CREATE INDEX "OrdenServicio_empresaId_estado_idx" ON "OrdenServicio"("empresaId", "estado");

-- CreateIndex
CREATE INDEX "OrdenServicio_conjuntoId_idx" ON "OrdenServicio"("conjuntoId");

-- CreateIndex
CREATE UNIQUE INDEX "OrdenServicio_empresaId_codigo_key" ON "OrdenServicio"("empresaId", "codigo");

-- CreateIndex
CREATE UNIQUE INDEX "OrdenServicioActividad_tareaId_key" ON "OrdenServicioActividad"("tareaId");

-- CreateIndex
CREATE INDEX "OrdenServicioActividad_ordenId_idx" ON "OrdenServicioActividad"("ordenId");

-- CreateIndex
CREATE INDEX "OrdenServicioRecurso_ordenId_idx" ON "OrdenServicioRecurso"("ordenId");

-- CreateIndex
CREATE INDEX "OrdenServicioEvento_ordenId_creadoEn_idx" ON "OrdenServicioEvento"("ordenId", "creadoEn");

-- CreateIndex
CREATE UNIQUE INDEX "OrdenServicioEntrega_ordenId_key" ON "OrdenServicioEntrega"("ordenId");

-- CreateIndex
CREATE UNIQUE INDEX "SolicitudFacturacion_ordenId_key" ON "SolicitudFacturacion"("ordenId");

-- CreateIndex
CREATE INDEX "SolicitudFacturacion_empresaId_estado_idx" ON "SolicitudFacturacion"("empresaId", "estado");

-- AddForeignKey
ALTER TABLE "LineaNegocio" ADD CONSTRAINT "LineaNegocio_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TratamientoTributario" ADD CONSTRAINT "TratamientoTributario_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConceptoCatalogo" ADD CONSTRAINT "ConceptoCatalogo_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConceptoCatalogo" ADD CONSTRAINT "ConceptoCatalogo_lineaId_fkey" FOREIGN KEY ("lineaId") REFERENCES "LineaNegocio"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConceptoCatalogo" ADD CONSTRAINT "ConceptoCatalogo_tratamientoId_fkey" FOREIGN KEY ("tratamientoId") REFERENCES "TratamientoTributario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudCotizacion" ADD CONSTRAINT "SolicitudCotizacion_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudCotizacion" ADD CONSTRAINT "SolicitudCotizacion_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "ClienteComercial"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudCotizacion" ADD CONSTRAINT "SolicitudCotizacion_novedadId_fkey" FOREIGN KEY ("novedadId") REFERENCES "NovedadOperativa"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cotizacion" ADD CONSTRAINT "Cotizacion_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cotizacion" ADD CONSTRAINT "Cotizacion_lineaId_fkey" FOREIGN KEY ("lineaId") REFERENCES "LineaNegocio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cotizacion" ADD CONSTRAINT "Cotizacion_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "ClienteComercial"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cotizacion" ADD CONSTRAINT "Cotizacion_solicitudId_fkey" FOREIGN KEY ("solicitudId") REFERENCES "SolicitudCotizacion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotizacionVersion" ADD CONSTRAINT "CotizacionVersion_cotizacionId_fkey" FOREIGN KEY ("cotizacionId") REFERENCES "Cotizacion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotizacionItem" ADD CONSTRAINT "CotizacionItem_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "CotizacionVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotizacionCosto" ADD CONSTRAINT "CotizacionCosto_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "CotizacionVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotizacionCosto" ADD CONSTRAINT "CotizacionCosto_proveedorId_fkey" FOREIGN KEY ("proveedorId") REFERENCES "Proveedor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotizacionEnvio" ADD CONSTRAINT "CotizacionEnvio_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "CotizacionVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotizacionDecision" ADD CONSTRAINT "CotizacionDecision_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "CotizacionVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotizacionEnlace" ADD CONSTRAINT "CotizacionEnlace_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "CotizacionVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicio" ADD CONSTRAINT "OrdenServicio_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicio" ADD CONSTRAINT "OrdenServicio_lineaId_fkey" FOREIGN KEY ("lineaId") REFERENCES "LineaNegocio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicio" ADD CONSTRAINT "OrdenServicio_cotizacionId_fkey" FOREIGN KEY ("cotizacionId") REFERENCES "Cotizacion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicio" ADD CONSTRAINT "OrdenServicio_versionAprobadaId_fkey" FOREIGN KEY ("versionAprobadaId") REFERENCES "CotizacionVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicio" ADD CONSTRAINT "OrdenServicio_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "ClienteComercial"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicio" ADD CONSTRAINT "OrdenServicio_conjuntoId_fkey" FOREIGN KEY ("conjuntoId") REFERENCES "Conjunto"("nit") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicio" ADD CONSTRAINT "OrdenServicio_ubicacionId_fkey" FOREIGN KEY ("ubicacionId") REFERENCES "Ubicacion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicioActividad" ADD CONSTRAINT "OrdenServicioActividad_ordenId_fkey" FOREIGN KEY ("ordenId") REFERENCES "OrdenServicio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicioActividad" ADD CONSTRAINT "OrdenServicioActividad_tareaId_fkey" FOREIGN KEY ("tareaId") REFERENCES "Tarea"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicioRecurso" ADD CONSTRAINT "OrdenServicioRecurso_ordenId_fkey" FOREIGN KEY ("ordenId") REFERENCES "OrdenServicio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicioRecurso" ADD CONSTRAINT "OrdenServicioRecurso_proveedorId_fkey" FOREIGN KEY ("proveedorId") REFERENCES "Proveedor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicioEvento" ADD CONSTRAINT "OrdenServicioEvento_ordenId_fkey" FOREIGN KEY ("ordenId") REFERENCES "OrdenServicio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdenServicioEntrega" ADD CONSTRAINT "OrdenServicioEntrega_ordenId_fkey" FOREIGN KEY ("ordenId") REFERENCES "OrdenServicio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudFacturacion" ADD CONSTRAINT "SolicitudFacturacion_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SolicitudFacturacion" ADD CONSTRAINT "SolicitudFacturacion_ordenId_fkey" FOREIGN KEY ("ordenId") REFERENCES "OrdenServicio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Restricciones que Prisma no modela.
ALTER TABLE "CotizacionItem" ADD CONSTRAINT "CotizacionItem_valores_check" CHECK ("cantidad" > 0 AND "precioUnitario" >= 0 AND "descuento" >= 0);
ALTER TABLE "CotizacionCosto" ADD CONSTRAINT "CotizacionCosto_valores_check" CHECK ("cantidad" > 0 AND "costoUnitario" >= 0);
ALTER TABLE "TratamientoTributario" ADD CONSTRAINT "TratamientoTributario_pct_check" CHECK ("administracionPct" BETWEEN 0 AND 100 AND "imprevistosPct" BETWEEN 0 AND 100 AND "utilidadPct" BETWEEN 0 AND 100 AND "tarifaIvaPct" BETWEEN 0 AND 100);
ALTER TABLE "OrdenServicioRecurso" ADD CONSTRAINT "OrdenServicioRecurso_cantidad_check" CHECK ("cantidad" > 0);

-- Una versión emitida no se modifica (salvo su estado y el PDF que se archiva al emitir).
CREATE OR REPLACE FUNCTION cotizacion_version_inmutable() RETURNS trigger AS $$
BEGIN
  IF OLD."estado" <> 'BORRADOR' AND (
    NEW."titulo" IS DISTINCT FROM OLD."titulo" OR NEW."alcance" IS DISTINCT FROM OLD."alcance" OR
    NEW."objeto" IS DISTINCT FROM OLD."objeto" OR NEW."condiciones" IS DISTINCT FROM OLD."condiciones" OR
    NEW."total" IS DISTINCT FROM OLD."total" OR NEW."subtotal" IS DISTINCT FROM OLD."subtotal" OR
    NEW."iva" IS DISTINCT FROM OLD."iva" OR NEW."aiu" IS DISTINCT FROM OLD."aiu" OR
    NEW."clienteSnapshot" IS DISTINCT FROM OLD."clienteSnapshot" OR NEW."fechaEmision" IS DISTINCT FROM OLD."fechaEmision" OR
    NEW."fechaVencimiento" IS DISTINCT FROM OLD."fechaVencimiento" OR
    (OLD."pdfSha256" IS NOT NULL AND NEW."pdfSha256" IS DISTINCT FROM OLD."pdfSha256")
  ) THEN
    RAISE EXCEPTION 'La versión % de la cotización ya fue emitida y no se modifica', OLD."numero";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "CotizacionVersion_inmutable" BEFORE UPDATE ON "CotizacionVersion"
FOR EACH ROW EXECUTE FUNCTION cotizacion_version_inmutable();

-- Los conceptos de una versión emitida tampoco cambian (el borrado en cascada sí se permite).
CREATE OR REPLACE FUNCTION cotizacion_item_inmutable() RETURNS trigger AS $$
DECLARE estado_version text;
BEGIN
  SELECT "estado"::text INTO estado_version FROM "CotizacionVersion" WHERE "id" = NEW."versionId";
  IF estado_version IS NOT NULL AND estado_version <> 'BORRADOR' THEN
    RAISE EXCEPTION 'Los conceptos de una versión emitida no se modifican';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "CotizacionItem_inmutable" BEFORE INSERT OR UPDATE ON "CotizacionItem"
FOR EACH ROW EXECUTE FUNCTION cotizacion_item_inmutable();

