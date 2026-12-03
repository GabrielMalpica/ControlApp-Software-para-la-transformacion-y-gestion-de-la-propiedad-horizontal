-- Rollback de la migración 20261007000000_categorias_perfiles_operativos.
-- Solo elimina lo que esa migración agregó; no toca datos previos.
-- Después de ejecutarlo: DELETE FROM "_prisma_migrations" WHERE migration_name = '20261007000000_categorias_perfiles_operativos';
BEGIN;
ALTER TABLE "DefinicionTareaPreventiva" DROP CONSTRAINT IF EXISTS "DefinicionTareaPreventiva_categoriaId_fkey";
ALTER TABLE "ConjuntoNecesidadOperario" DROP CONSTRAINT IF EXISTS "ConjuntoNecesidadOperario_perfilId_fkey";
DROP INDEX IF EXISTS "DefinicionTareaPreventiva_categoriaId_idx";
DROP INDEX IF EXISTS "ConjuntoNecesidadOperario_perfilId_idx";
ALTER TABLE "Tarea" DROP COLUMN IF EXISTS "categoriaId", DROP COLUMN IF EXISTS "ordenEnCategoria",
  DROP COLUMN IF EXISTS "reasignadaAutomaticamente", DROP COLUMN IF EXISTS "necesidadPrevistaId";
ALTER TABLE "DefinicionTareaPreventiva" DROP COLUMN IF EXISTS "categoriaId", DROP COLUMN IF EXISTS "ordenEnCategoria";
ALTER TABLE "ConjuntoNecesidadOperario" DROP COLUMN IF EXISTS "perfilId";
DROP TABLE IF EXISTS "PerfilOperativoCategoria";
DROP TABLE IF EXISTS "PerfilOperativo";
DROP TABLE IF EXISTS "CategoriaTarea";
COMMIT;
