-- Base compartida de los módulos Piscinas (01) y Comercial (02).
-- Diseño: docs/modulos/piscinas-comercial.md (sección F). Solo agrega: columnas
-- que aceptan nulo o con valor por defecto, tablas y tipos nuevos. Sin DROP.

-- CreateEnum
CREATE TYPE "TipoClienteComercial" AS ENUM ('PROPIEDAD_HORIZONTAL', 'EMPRESA', 'PERSONA_NATURAL');

-- CreateEnum
CREATE TYPE "EstadoClienteComercial" AS ENUM ('PROSPECTO', 'CLIENTE', 'INACTIVO');

-- CreateEnum
CREATE TYPE "ClasificacionNovedadOperativa" AS ENUM ('PENDIENTE', 'ORDINARIA', 'ADICIONAL', 'SEGURIDAD');

-- CreateEnum
CREATE TYPE "EstadoNovedadOperativa" AS ENUM ('ABIERTA', 'EN_GESTION', 'RESUELTA', 'DESCARTADA');

-- AlterTable
ALTER TABLE "Conjunto" ADD COLUMN     "esSedeTecnica" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Tarea" ADD COLUMN     "origenId" INTEGER,
ADD COLUMN     "origenTipo" TEXT;

-- CreateTable
CREATE TABLE "ConsecutivoDocumento" (
    "empresaId" TEXT NOT NULL,
    "tipoDocumento" TEXT NOT NULL,
    "serie" TEXT NOT NULL,
    "anio" INTEGER NOT NULL,
    "ultimo" INTEGER NOT NULL DEFAULT 0,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConsecutivoDocumento_pkey" PRIMARY KEY ("empresaId","tipoDocumento","serie","anio")
);

-- CreateTable
CREATE TABLE "ClienteComercial" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "tipo" "TipoClienteComercial" NOT NULL,
    "estado" "EstadoClienteComercial" NOT NULL DEFAULT 'PROSPECTO',
    "nombre" TEXT NOT NULL,
    "tipoDocumento" TEXT,
    "documento" TEXT,
    "documentoNormalizado" TEXT,
    "correo" TEXT,
    "telefono" TEXT,
    "direccion" TEXT,
    "ciudad" TEXT,
    "contactoNombre" TEXT,
    "contactoCargo" TEXT,
    "observaciones" TEXT,
    "lineasNegocio" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "conjuntoId" TEXT,
    "creadoPorId" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,
    "convertidoEn" TIMESTAMP(3),

    CONSTRAINT "ClienteComercial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NovedadOperativa" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "conjuntoId" TEXT NOT NULL,
    "ubicacionId" INTEGER,
    "elementoId" INTEGER,
    "tareaId" INTEGER,
    "origenTipo" TEXT,
    "origenId" INTEGER,
    "titulo" TEXT NOT NULL,
    "descripcion" TEXT NOT NULL,
    "evidencias" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "clasificacion" "ClasificacionNovedadOperativa" NOT NULL DEFAULT 'PENDIENTE',
    "estado" "EstadoNovedadOperativa" NOT NULL DEFAULT 'ABIERTA',
    "reportadaPorId" TEXT,
    "clasificadaPorId" TEXT,
    "clasificadaEn" TIMESTAMP(3),
    "resolucion" TEXT,
    "resueltaPorId" TEXT,
    "resueltaEn" TIMESTAMP(3),
    "creadaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadaEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NovedadOperativa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Proveedor" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "tipoDocumento" TEXT,
    "documento" TEXT,
    "documentoNormalizado" TEXT,
    "contactoNombre" TEXT,
    "telefono" TEXT,
    "correo" TEXT,
    "direccion" TEXT,
    "ciudad" TEXT,
    "categorias" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "observaciones" TEXT,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creadoPorId" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Proveedor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClienteComercial_conjuntoId_key" ON "ClienteComercial"("conjuntoId");

-- CreateIndex
CREATE INDEX "ClienteComercial_empresaId_estado_idx" ON "ClienteComercial"("empresaId", "estado");

-- CreateIndex
CREATE INDEX "ClienteComercial_empresaId_nombre_idx" ON "ClienteComercial"("empresaId", "nombre");

-- CreateIndex
CREATE UNIQUE INDEX "ClienteComercial_empresaId_documentoNormalizado_key" ON "ClienteComercial"("empresaId", "documentoNormalizado");

-- CreateIndex
CREATE INDEX "NovedadOperativa_conjuntoId_estado_idx" ON "NovedadOperativa"("conjuntoId", "estado");

-- CreateIndex
CREATE INDEX "NovedadOperativa_empresaId_estado_creadaEn_idx" ON "NovedadOperativa"("empresaId", "estado", "creadaEn");

-- CreateIndex
CREATE INDEX "NovedadOperativa_origenTipo_origenId_idx" ON "NovedadOperativa"("origenTipo", "origenId");

-- CreateIndex
CREATE INDEX "NovedadOperativa_tareaId_idx" ON "NovedadOperativa"("tareaId");

-- CreateIndex
CREATE INDEX "Proveedor_empresaId_activo_idx" ON "Proveedor"("empresaId", "activo");

-- CreateIndex
CREATE UNIQUE INDEX "Proveedor_empresaId_documentoNormalizado_key" ON "Proveedor"("empresaId", "documentoNormalizado");

-- CreateIndex
CREATE INDEX "Tarea_origen_idx" ON "Tarea"("origenTipo", "origenId");

-- AddForeignKey
ALTER TABLE "ConsecutivoDocumento" ADD CONSTRAINT "ConsecutivoDocumento_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClienteComercial" ADD CONSTRAINT "ClienteComercial_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClienteComercial" ADD CONSTRAINT "ClienteComercial_conjuntoId_fkey" FOREIGN KEY ("conjuntoId") REFERENCES "Conjunto"("nit") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NovedadOperativa" ADD CONSTRAINT "NovedadOperativa_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NovedadOperativa" ADD CONSTRAINT "NovedadOperativa_conjuntoId_fkey" FOREIGN KEY ("conjuntoId") REFERENCES "Conjunto"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NovedadOperativa" ADD CONSTRAINT "NovedadOperativa_ubicacionId_fkey" FOREIGN KEY ("ubicacionId") REFERENCES "Ubicacion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NovedadOperativa" ADD CONSTRAINT "NovedadOperativa_elementoId_fkey" FOREIGN KEY ("elementoId") REFERENCES "Elemento"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NovedadOperativa" ADD CONSTRAINT "NovedadOperativa_tareaId_fkey" FOREIGN KEY ("tareaId") REFERENCES "Tarea"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proveedor" ADD CONSTRAINT "Proveedor_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;


-- Restricciones que Prisma no modela (como en agenda_recursos).
ALTER TABLE "ConsecutivoDocumento" ADD CONSTRAINT "ConsecutivoDocumento_ultimo_check" CHECK ("ultimo" >= 0);
ALTER TABLE "ConsecutivoDocumento" ADD CONSTRAINT "ConsecutivoDocumento_anio_check" CHECK ("anio" BETWEEN 2000 AND 9999);
