-- Expediente laboral (docs/expediente-laboral.md). Migración aditiva: dos tablas
-- nuevas, sin datos. El catálogo base de cada empresa lo crea el backend la
-- primera vez que se consulta (ExpedienteLaboralService.asegurarCatalogo).

-- CreateEnum
CREATE TYPE "CategoriaDocumentoLaboral" AS ENUM ('CONTRATACION', 'SEGURIDAD_SOCIAL', 'IDENTIFICACION_HOJA_VIDA', 'FORMACION_CERTIFICACIONES', 'SALUD_OCUPACIONAL', 'RETIRO', 'OTROS');

-- CreateEnum
CREATE TYPE "EstadoDocumentoLaboral" AS ENUM ('VIGENTE', 'REEMPLAZADO', 'ANULADO');

-- CreateEnum
CREATE TYPE "OrigenDocumentoLaboral" AS ENUM ('CREACION_USUARIO', 'EXPEDIENTE', 'CARGA_MASIVA', 'MIGRACION');

-- CreateTable
CREATE TABLE "TipoDocumentoLaboral" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "categoria" "CategoriaDocumentoLaboral" NOT NULL,
    "descripcion" TEXT,
    "permiteVarios" BOOLEAN NOT NULL DEFAULT false,
    "manejaVencimiento" BOOLEAN NOT NULL DEFAULT false,
    "diasAvisoVencimiento" INTEGER NOT NULL DEFAULT 30,
    "requeridoParaRoles" "Rol"[] DEFAULT ARRAY[]::"Rol"[],
    "requeridoParaFunciones" "TipoFuncion"[] DEFAULT ARRAY[]::"TipoFuncion"[],
    "sistema" BOOLEAN NOT NULL DEFAULT false,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TipoDocumentoLaboral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentoLaboral" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "tipoDocumentoId" INTEGER NOT NULL,
    "cadenaId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "reemplazaAId" INTEGER,
    "estado" "EstadoDocumentoLaboral" NOT NULL DEFAULT 'VIGENTE',
    "origen" "OrigenDocumentoLaboral" NOT NULL DEFAULT 'EXPEDIENTE',
    "driveFileId" TEXT,
    "urlExterna" TEXT,
    "nombreArchivo" TEXT NOT NULL,
    "mimeType" TEXT,
    "tamanoBytes" INTEGER,
    "sha256" TEXT,
    "fechaExpedicion" DATE,
    "fechaVencimiento" DATE,
    "observaciones" TEXT,
    "requiereActualizacion" BOOLEAN NOT NULL DEFAULT false,
    "motivoActualizacion" TEXT,
    "subidoPorId" TEXT NOT NULL,
    "subidoPorNombre" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,
    "anuladoPorId" TEXT,
    "anuladoPorNombre" TEXT,
    "anuladoEn" TIMESTAMP(3),
    "motivoAnulacion" TEXT,

    CONSTRAINT "DocumentoLaboral_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TipoDocumentoLaboral_empresaId_activo_idx" ON "TipoDocumentoLaboral"("empresaId", "activo");

-- CreateIndex
CREATE UNIQUE INDEX "TipoDocumentoLaboral_empresaId_codigo_key" ON "TipoDocumentoLaboral"("empresaId", "codigo");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentoLaboral_driveFileId_key" ON "DocumentoLaboral"("driveFileId");

-- CreateIndex
CREATE INDEX "DocumentoLaboral_empresaId_usuarioId_estado_idx" ON "DocumentoLaboral"("empresaId", "usuarioId", "estado");

-- CreateIndex
CREATE INDEX "DocumentoLaboral_empresaId_estado_fechaVencimiento_idx" ON "DocumentoLaboral"("empresaId", "estado", "fechaVencimiento");

-- CreateIndex
CREATE INDEX "DocumentoLaboral_cadenaId_idx" ON "DocumentoLaboral"("cadenaId");

-- CreateIndex
CREATE INDEX "DocumentoLaboral_reemplazaAId_idx" ON "DocumentoLaboral"("reemplazaAId");

-- CreateIndex
CREATE INDEX "DocumentoLaboral_empresaId_sha256_idx" ON "DocumentoLaboral"("empresaId", "sha256");

-- AddForeignKey
ALTER TABLE "TipoDocumentoLaboral" ADD CONSTRAINT "TipoDocumentoLaboral_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentoLaboral" ADD CONSTRAINT "DocumentoLaboral_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentoLaboral" ADD CONSTRAINT "DocumentoLaboral_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentoLaboral" ADD CONSTRAINT "DocumentoLaboral_tipoDocumentoId_fkey" FOREIGN KEY ("tipoDocumentoId") REFERENCES "TipoDocumentoLaboral"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentoLaboral" ADD CONSTRAINT "DocumentoLaboral_reemplazaAId_fkey" FOREIGN KEY ("reemplazaAId") REFERENCES "DocumentoLaboral"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Cada versión guarda su archivo en Drive o, solo para enlaces heredados, una
-- URL externa: nunca las dos ni ninguna.
ALTER TABLE "DocumentoLaboral" ADD CONSTRAINT "DocumentoLaboral_archivo_check"
  CHECK (("driveFileId" IS NULL) <> ("urlExterna" IS NULL));
ALTER TABLE "DocumentoLaboral" ADD CONSTRAINT "DocumentoLaboral_version_check"
  CHECK ("version" >= 1 AND ("tamanoBytes" IS NULL OR "tamanoBytes" >= 0));
ALTER TABLE "DocumentoLaboral" ADD CONSTRAINT "DocumentoLaboral_anulacion_check"
  CHECK ("estado" <> 'ANULADO' OR ("anuladoEn" IS NOT NULL AND "motivoAnulacion" IS NOT NULL));
ALTER TABLE "TipoDocumentoLaboral" ADD CONSTRAINT "TipoDocumentoLaboral_aviso_check"
  CHECK ("diasAvisoVencimiento" BETWEEN 0 AND 365);

-- La historia del expediente no se reescribe: el archivo, la persona, el tipo
-- y la cadena de versiones de una fila no cambian nunca. De una versión
-- vigente solo cambian sus datos (fechas, observaciones, marca de
-- actualización) y su estado; una reemplazada solo puede volver a vigente
-- (cuando se anula la que la reemplazó); una anulada no cambia.
CREATE OR REPLACE FUNCTION documento_laboral_inmutable() RETURNS trigger AS $$
BEGIN
  IF NEW."empresaId" IS DISTINCT FROM OLD."empresaId" OR NEW."usuarioId" IS DISTINCT FROM OLD."usuarioId" OR
     NEW."tipoDocumentoId" IS DISTINCT FROM OLD."tipoDocumentoId" OR NEW."cadenaId" IS DISTINCT FROM OLD."cadenaId" OR
     NEW."version" IS DISTINCT FROM OLD."version" OR NEW."reemplazaAId" IS DISTINCT FROM OLD."reemplazaAId" OR
     NEW."driveFileId" IS DISTINCT FROM OLD."driveFileId" OR NEW."urlExterna" IS DISTINCT FROM OLD."urlExterna" OR
     NEW."nombreArchivo" IS DISTINCT FROM OLD."nombreArchivo" OR NEW."mimeType" IS DISTINCT FROM OLD."mimeType" OR
     NEW."tamanoBytes" IS DISTINCT FROM OLD."tamanoBytes" OR NEW."sha256" IS DISTINCT FROM OLD."sha256" OR
     NEW."origen" IS DISTINCT FROM OLD."origen" OR NEW."subidoPorId" IS DISTINCT FROM OLD."subidoPorId" OR
     NEW."subidoPorNombre" IS DISTINCT FROM OLD."subidoPorNombre" OR NEW."creadoEn" IS DISTINCT FROM OLD."creadoEn" THEN
    RAISE EXCEPTION 'El archivo y el origen de un documento laboral no se modifican (documento %)', OLD."id";
  END IF;
  IF OLD."estado" = 'ANULADO' THEN
    RAISE EXCEPTION 'Un documento laboral anulado no se modifica (documento %)', OLD."id";
  END IF;
  IF OLD."estado" = 'REEMPLAZADO' AND (
    NEW."estado" <> 'VIGENTE' OR
    NEW."fechaExpedicion" IS DISTINCT FROM OLD."fechaExpedicion" OR NEW."fechaVencimiento" IS DISTINCT FROM OLD."fechaVencimiento" OR
    NEW."observaciones" IS DISTINCT FROM OLD."observaciones" OR
    NEW."requiereActualizacion" IS DISTINCT FROM OLD."requiereActualizacion" OR
    NEW."motivoActualizacion" IS DISTINCT FROM OLD."motivoActualizacion"
  ) THEN
    RAISE EXCEPTION 'Una versión reemplazada de un documento laboral no se modifica (documento %)', OLD."id";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "DocumentoLaboral_inmutable" BEFORE UPDATE ON "DocumentoLaboral"
FOR EACH ROW EXECUTE FUNCTION documento_laboral_inmutable();

-- Solo se borra (purga) una versión anulada.
CREATE OR REPLACE FUNCTION documento_laboral_solo_purga_anulado() RETURNS trigger AS $$
BEGIN
  IF OLD."estado" <> 'ANULADO' THEN
    RAISE EXCEPTION 'Solo se puede purgar un documento laboral anulado (documento %)', OLD."id";
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "DocumentoLaboral_solo_purga_anulado" BEFORE DELETE ON "DocumentoLaboral"
FOR EACH ROW EXECUTE FUNCTION documento_laboral_solo_purga_anulado();
