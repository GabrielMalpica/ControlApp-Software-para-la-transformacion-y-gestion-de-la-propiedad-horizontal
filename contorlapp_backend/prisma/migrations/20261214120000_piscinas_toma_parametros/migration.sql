-- Piscinas: check "requiere toma de parámetros" en preventivas y tareas,
-- toma ligada a la tarea, tomas tardías y bitácora del art. 16 (Res. 234/2026).
-- Solo agrega columnas y una tabla: no cambia datos existentes.

-- AlterTable
ALTER TABLE "DefinicionTareaPreventiva" ADD COLUMN     "requiereTomaParametros" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Tarea" ADD COLUMN     "requiereTomaParametros" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MedicionPiscina" ADD COLUMN     "medidaPorId" TEXT,
ADD COLUMN     "motivoTardia" TEXT,
ADD COLUMN     "tardia" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tareaId" INTEGER;

-- AlterTable
ALTER TABLE "ResultadoParametro" ADD COLUMN     "motivo" TEXT;

-- CreateTable
CREATE TABLE "RegistroOperacionPiscina" (
    "id" SERIAL NOT NULL,
    "medicionId" INTEGER NOT NULL,
    "piscinaId" INTEGER NOT NULL,
    "banistas" INTEGER,
    "retrolavado" BOOLEAN,
    "retrolavadoMin" INTEGER,
    "horasBomba" DECIMAL(6,2),
    "aguaReposicionM3" DECIMAL(10,3),
    "presionFiltro" DECIMAL(8,2),
    "fondoVisible" BOOLEAN,
    "averias" TEXT,
    "mantenimientos" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistroOperacionPiscina_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RegistroOperacionPiscina_medicionId_key" ON "RegistroOperacionPiscina"("medicionId");

-- CreateIndex
CREATE INDEX "RegistroOperacionPiscina_piscinaId_idx" ON "RegistroOperacionPiscina"("piscinaId");

-- CreateIndex
CREATE INDEX "MedicionPiscina_tareaId_idx" ON "MedicionPiscina"("tareaId");

-- AddForeignKey
ALTER TABLE "MedicionPiscina" ADD CONSTRAINT "MedicionPiscina_tareaId_fkey" FOREIGN KEY ("tareaId") REFERENCES "Tarea"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistroOperacionPiscina" ADD CONSTRAINT "RegistroOperacionPiscina_medicionId_fkey" FOREIGN KEY ("medicionId") REFERENCES "MedicionPiscina"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Valores de la bitácora que nunca son negativos.
ALTER TABLE "RegistroOperacionPiscina" ADD CONSTRAINT "RegistroOperacionPiscina_no_negativos_check" CHECK (
    ("banistas" IS NULL OR "banistas" >= 0)
    AND ("retrolavadoMin" IS NULL OR "retrolavadoMin" >= 0)
    AND ("horasBomba" IS NULL OR ("horasBomba" >= 0 AND "horasBomba" <= 24))
    AND ("aguaReposicionM3" IS NULL OR "aguaReposicionM3" >= 0)
    AND ("presionFiltro" IS NULL OR "presionFiltro" >= 0)
);

-- Toda tarea que nace de una preventiva marcada pide la toma de parámetros,
-- venga del camino que venga del generador (bloques, rescates, reemplazos,
-- publicación): se copia al insertarla.
CREATE OR REPLACE FUNCTION tarea_copiar_toma_parametros() RETURNS trigger AS $$
BEGIN
  IF NEW."definicionId" IS NOT NULL AND NEW."requiereTomaParametros" = false THEN
    SELECT d."requiereTomaParametros" INTO NEW."requiereTomaParametros"
      FROM "DefinicionTareaPreventiva" d WHERE d."id" = NEW."definicionId";
    NEW."requiereTomaParametros" := COALESCE(NEW."requiereTomaParametros", false);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Tarea_copiar_toma_parametros"
  BEFORE INSERT ON "Tarea"
  FOR EACH ROW EXECUTE FUNCTION tarea_copiar_toma_parametros();

-- Si cambia el check de la preventiva, sus tareas aún abiertas (borrador o
-- publicadas sin cerrar) lo siguen; el historial cerrado no se toca.
CREATE OR REPLACE FUNCTION definicion_sincronizar_toma_parametros() RETURNS trigger AS $$
BEGIN
  IF NEW."requiereTomaParametros" IS DISTINCT FROM OLD."requiereTomaParametros" THEN
    UPDATE "Tarea" SET "requiereTomaParametros" = NEW."requiereTomaParametros"
      WHERE "definicionId" = NEW."id"
        AND "estado" IN ('ASIGNADA', 'EN_PROCESO', 'PENDIENTE_REPROGRAMACION');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "DefinicionTareaPreventiva_sincronizar_toma_parametros"
  AFTER UPDATE OF "requiereTomaParametros" ON "DefinicionTareaPreventiva"
  FOR EACH ROW EXECUTE FUNCTION definicion_sincronizar_toma_parametros();
