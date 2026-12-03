-- Módulo 01: Gestión integral de piscinas (docs/piscinas.md).
-- Solo agrega tablas y tipos nuevos; ninguna tabla existente cambia.

-- CreateEnum
CREATE TYPE "TipoEstanque" AS ENUM ('PISCINA', 'PISCINA_INFANTIL', 'JACUZZI', 'CHAPOTEADERO', 'OTRO');

-- CreateEnum
CREATE TYPE "FormaEstanque" AS ENUM ('RECTANGULAR', 'CIRCULAR', 'IRREGULAR');

-- CreateEnum
CREATE TYPE "MetodoVolumen" AS ENUM ('RECTANGULAR', 'CIRCULAR', 'ZONAS', 'ZONAS_IGUALES_ESTIMADO', 'MEDICION_TECNICA');

-- CreateEnum
CREATE TYPE "EstadoOperativoPiscina" AS ENUM ('HABILITADA', 'EN_MANTENIMIENTO', 'EN_TRATAMIENTO', 'PENDIENTE_VERIFICACION', 'RESTRINGIDA', 'CERRADA_TEMPORALMENTE', 'INACTIVA');

-- CreateEnum
CREATE TYPE "EstadoDatoMedicion" AS ENUM ('MEDIDO', 'NO_MEDIDO', 'INVALIDO');

-- CreateEnum
CREATE TYPE "SemaforoPiscina" AS ENUM ('VERDE', 'AMARILLO', 'ROJO', 'GRIS');

-- CreateEnum
CREATE TYPE "TipoAlertaPiscina" AS ENUM ('PARAMETRO', 'LABORATORIO');

-- CreateEnum
CREATE TYPE "EstadoAlertaPiscina" AS ENUM ('ABIERTA', 'EN_TRATAMIENTO', 'RESUELTA', 'DESCARTADA');

-- CreateEnum
CREATE TYPE "CategoriaQuimica" AS ENUM ('INCREMENTADOR_PH', 'REDUCTOR_PH', 'INCREMENTADOR_ALCALINIDAD', 'DESINFECTANTE', 'ALGICIDA', 'CLARIFICANTE', 'FLOCULANTE', 'CORRECTOR_DUREZA', 'ESTABILIZADOR', 'OTRO');

-- CreateEnum
CREATE TYPE "EstadoFormulaDosificacion" AS ENUM ('BORRADOR', 'VALIDADA', 'RETIRADA');

-- CreateEnum
CREATE TYPE "EstadoTratamientoPiscina" AS ENUM ('REVISION_TECNICA', 'PENDIENTE_APROBACION', 'AUTORIZADO', 'VERIFICADO_EFECTIVO', 'NO_EFECTIVO', 'NO_APLICADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "TipoAnalisisLaboratorio" AS ENUM ('FISICOQUIMICO', 'MICROBIOLOGICO');

-- CreateEnum
CREATE TYPE "ConceptoLaboratorio" AS ENUM ('PENDIENTE', 'FAVORABLE', 'DESFAVORABLE');

-- CreateTable
CREATE TABLE "Piscina" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "conjuntoId" TEXT NOT NULL,
    "elementoId" INTEGER NOT NULL,
    "nombre" TEXT NOT NULL,
    "tipo" "TipoEstanque" NOT NULL,
    "forma" "FormaEstanque" NOT NULL,
    "largoM" DECIMAL(8,3),
    "anchoM" DECIMAL(8,3),
    "diametroM" DECIMAL(8,3),
    "profundidadMinM" DECIMAL(6,3),
    "profundidadMaxM" DECIMAL(6,3),
    "profundidadPromedioM" DECIMAL(6,3),
    "metodoVolumen" "MetodoVolumen",
    "volumenEstimadoM3" DECIMAL(12,3),
    "volumenEsAproximado" BOOLEAN NOT NULL DEFAULT false,
    "volumenConfirmadoM3" DECIMAL(12,3),
    "volumenConfirmadoPor" TEXT,
    "volumenConfirmadoEn" TIMESTAMP(3),
    "volumenConfirmadoNota" TEXT,
    "revestimiento" TEXT,
    "sistemaFiltracion" TEXT,
    "bombas" TEXT,
    "capacidadFiltracion" TEXT,
    "sistemaDesinfeccion" TEXT,
    "horarioFuncionamiento" TEXT,
    "supervisorId" TEXT,
    "estadoOperativo" "EstadoOperativoPiscina" NOT NULL DEFAULT 'HABILITADA',
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "fotos" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "observaciones" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Piscina_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PiscinaZona" (
    "id" SERIAL NOT NULL,
    "piscinaId" INTEGER NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "nombre" TEXT NOT NULL,
    "areaM2" DECIMAL(10,3),
    "profundidadPromedioM" DECIMAL(6,3) NOT NULL,

    CONSTRAINT "PiscinaZona_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ParametroAgua" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "unidad" TEXT NOT NULL,
    "descripcion" TEXT,
    "decimales" INTEGER NOT NULL DEFAULT 2,
    "orden" INTEGER NOT NULL DEFAULT 100,
    "activo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ParametroAgua_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RangoParametroVersion" (
    "id" SERIAL NOT NULL,
    "parametroId" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "tipoEstanque" "TipoEstanque",
    "minimo" DECIMAL(12,4),
    "maximo" DECIMAL(12,4),
    "objetivo" DECIMAL(12,4),
    "criticoMinimo" DECIMAL(12,4),
    "criticoMaximo" DECIMAL(12,4),
    "fuente" TEXT NOT NULL,
    "causasPosibles" TEXT,
    "accionesRecomendadas" TEXT,
    "restriccionesUso" TEXT,
    "requiereRevisionTecnica" BOOLEAN NOT NULL DEFAULT false,
    "vigenteDesde" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "vigenteHasta" TIMESTAMP(3),
    "creadoPorId" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RangoParametroVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PiscinaParametroConfig" (
    "id" SERIAL NOT NULL,
    "piscinaId" INTEGER NOT NULL,
    "parametroId" INTEGER NOT NULL,
    "frecuenciaHoras" INTEGER NOT NULL DEFAULT 24,
    "obligatorio" BOOLEAN NOT NULL DEFAULT true,
    "activo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "PiscinaParametroConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicionPiscina" (
    "id" SERIAL NOT NULL,
    "piscinaId" INTEGER NOT NULL,
    "empresaId" TEXT NOT NULL,
    "conjuntoId" TEXT NOT NULL,
    "fechaHora" TIMESTAMP(3) NOT NULL,
    "registradaPorId" TEXT NOT NULL,
    "registradaPorRol" TEXT,
    "metodo" TEXT,
    "equipo" TEXT,
    "observaciones" TEXT,
    "evidencias" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "estadoObservado" "EstadoOperativoPiscina",
    "clienteMedicionId" TEXT,
    "sinConexion" BOOLEAN NOT NULL DEFAULT false,
    "recibidaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "anulada" BOOLEAN NOT NULL DEFAULT false,
    "anuladaMotivo" TEXT,
    "anuladaPorId" TEXT,
    "anuladaEn" TIMESTAMP(3),

    CONSTRAINT "MedicionPiscina_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResultadoParametro" (
    "id" SERIAL NOT NULL,
    "medicionId" INTEGER NOT NULL,
    "parametroId" INTEGER NOT NULL,
    "estadoDato" "EstadoDatoMedicion" NOT NULL,
    "valor" DECIMAL(12,4),
    "unidad" TEXT NOT NULL,
    "rangoVersionId" INTEGER,
    "semaforo" "SemaforoPiscina" NOT NULL,
    "desviacion" DECIMAL(12,4),
    "evaluacionJson" JSONB NOT NULL,

    CONSTRAINT "ResultadoParametro_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertaPiscina" (
    "id" SERIAL NOT NULL,
    "piscinaId" INTEGER NOT NULL,
    "empresaId" TEXT NOT NULL,
    "conjuntoId" TEXT NOT NULL,
    "tipo" "TipoAlertaPiscina" NOT NULL,
    "parametroId" INTEGER,
    "nivel" "SemaforoPiscina" NOT NULL,
    "estado" "EstadoAlertaPiscina" NOT NULL DEFAULT 'ABIERTA',
    "mensaje" TEXT NOT NULL,
    "resultadoOrigenId" INTEGER,
    "ultimoResultadoId" INTEGER,
    "laboratorioId" INTEGER,
    "escalamientos" INTEGER NOT NULL DEFAULT 0,
    "claveAbierta" TEXT,
    "abiertaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadaEn" TIMESTAMP(3) NOT NULL,
    "cerradaEn" TIMESTAMP(3),
    "cerradaPorId" TEXT,
    "motivoCierre" TEXT,

    CONSTRAINT "AlertaPiscina_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductoQuimico" (
    "id" SERIAL NOT NULL,
    "empresaId" TEXT NOT NULL,
    "insumoId" INTEGER NOT NULL,
    "categoria" "CategoriaQuimica" NOT NULL,
    "fabricante" TEXT,
    "principioActivo" TEXT,
    "concentracion" TEXT,
    "presentacion" TEXT,
    "condicionesAplicacion" TEXT,
    "restricciones" TEXT,
    "tiempoEspera" TEXT,
    "epp" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "fichaTecnicaUrl" TEXT,
    "hojaSeguridadUrl" TEXT,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "validadoPorId" TEXT,
    "validadoEn" TIMESTAMP(3),
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductoQuimico_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncompatibilidadQuimica" (
    "id" SERIAL NOT NULL,
    "productoId" INTEGER NOT NULL,
    "incompatibleConId" INTEGER NOT NULL,
    "motivo" TEXT NOT NULL,

    CONSTRAINT "IncompatibilidadQuimica_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FormulaDosificacion" (
    "id" SERIAL NOT NULL,
    "productoId" INTEGER NOT NULL,
    "parametroId" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "estado" "EstadoFormulaDosificacion" NOT NULL DEFAULT 'BORRADOR',
    "direccion" TEXT NOT NULL,
    "dosisReferencia" DECIMAL(12,4) NOT NULL,
    "unidadDosis" TEXT NOT NULL,
    "volumenReferenciaM3" DECIMAL(12,3) NOT NULL,
    "cambioReferencia" DECIMAL(12,4) NOT NULL,
    "dosisMaximaPorM3" DECIMAL(12,4),
    "condicionesJson" JSONB,
    "requiereAprobacion" BOOLEAN NOT NULL DEFAULT false,
    "tiempoEsperaHoras" INTEGER,
    "fuente" TEXT NOT NULL,
    "validadoPorId" TEXT,
    "validadoEn" TIMESTAMP(3),
    "creadoPorId" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FormulaDosificacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TratamientoPiscina" (
    "id" SERIAL NOT NULL,
    "piscinaId" INTEGER NOT NULL,
    "empresaId" TEXT NOT NULL,
    "conjuntoId" TEXT NOT NULL,
    "alertaId" INTEGER NOT NULL,
    "parametroId" INTEGER,
    "tareaId" INTEGER,
    "estado" "EstadoTratamientoPiscina" NOT NULL,
    "motivoRevision" TEXT,
    "productoId" INTEGER,
    "formulaId" INTEGER,
    "formulaVersion" INTEGER,
    "volumenUsadoM3" DECIMAL(12,3),
    "valorInicial" DECIMAL(12,4),
    "objetivo" DECIMAL(12,4),
    "cantidadRecomendada" DECIMAL(12,4),
    "cantidadAutorizada" DECIMAL(12,4),
    "unidad" TEXT,
    "escalonado" BOOLEAN NOT NULL DEFAULT false,
    "calculoJson" JSONB NOT NULL,
    "requiereAprobacion" BOOLEAN NOT NULL DEFAULT false,
    "aprobadoPorId" TEXT,
    "aprobadoEn" TIMESTAMP(3),
    "cantidadAplicada" DECIMAL(12,4),
    "motivoDiferencia" TEXT,
    "verificacionResultadoId" INTEGER,
    "verificadoPorId" TEXT,
    "verificadoEn" TIMESTAMP(3),
    "observacionVerificacion" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TratamientoPiscina_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResultadoLaboratorio" (
    "id" SERIAL NOT NULL,
    "piscinaId" INTEGER NOT NULL,
    "empresaId" TEXT NOT NULL,
    "conjuntoId" TEXT NOT NULL,
    "laboratorio" TEXT NOT NULL,
    "tipo" "TipoAnalisisLaboratorio" NOT NULL,
    "fechaMuestra" TIMESTAMP(3) NOT NULL,
    "fechaResultado" TIMESTAMP(3),
    "resultadosJson" JSONB NOT NULL,
    "concepto" "ConceptoLaboratorio" NOT NULL DEFAULT 'PENDIENTE',
    "archivoUrl" TEXT,
    "observaciones" TEXT,
    "registradoPorId" TEXT NOT NULL,
    "revisadoPorId" TEXT,
    "revisadoEn" TIMESTAMP(3),
    "alertaId" INTEGER,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResultadoLaboratorio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PiscinaEstadoHistorial" (
    "id" SERIAL NOT NULL,
    "piscinaId" INTEGER NOT NULL,
    "estadoAnterior" "EstadoOperativoPiscina" NOT NULL,
    "estadoNuevo" "EstadoOperativoPiscina" NOT NULL,
    "motivo" TEXT NOT NULL,
    "condicionesReapertura" TEXT,
    "contextoJson" JSONB,
    "actorId" TEXT NOT NULL,
    "actorRol" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PiscinaEstadoHistorial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_PiscinaOperarios" (
    "A" TEXT NOT NULL,
    "B" INTEGER NOT NULL,

    CONSTRAINT "_PiscinaOperarios_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "Piscina_elementoId_key" ON "Piscina"("elementoId");

-- CreateIndex
CREATE INDEX "Piscina_conjuntoId_activo_idx" ON "Piscina"("conjuntoId", "activo");

-- CreateIndex
CREATE INDEX "Piscina_empresaId_estadoOperativo_idx" ON "Piscina"("empresaId", "estadoOperativo");

-- CreateIndex
CREATE INDEX "PiscinaZona_piscinaId_idx" ON "PiscinaZona"("piscinaId");

-- CreateIndex
CREATE UNIQUE INDEX "ParametroAgua_empresaId_codigo_key" ON "ParametroAgua"("empresaId", "codigo");

-- CreateIndex
CREATE INDEX "RangoParametroVersion_parametroId_vigenteHasta_idx" ON "RangoParametroVersion"("parametroId", "vigenteHasta");

-- CreateIndex
CREATE UNIQUE INDEX "RangoParametroVersion_parametroId_version_key" ON "RangoParametroVersion"("parametroId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "PiscinaParametroConfig_piscinaId_parametroId_key" ON "PiscinaParametroConfig"("piscinaId", "parametroId");

-- CreateIndex
CREATE UNIQUE INDEX "MedicionPiscina_clienteMedicionId_key" ON "MedicionPiscina"("clienteMedicionId");

-- CreateIndex
CREATE INDEX "MedicionPiscina_piscinaId_fechaHora_idx" ON "MedicionPiscina"("piscinaId", "fechaHora");

-- CreateIndex
CREATE INDEX "MedicionPiscina_conjuntoId_fechaHora_idx" ON "MedicionPiscina"("conjuntoId", "fechaHora");

-- CreateIndex
CREATE INDEX "ResultadoParametro_parametroId_idx" ON "ResultadoParametro"("parametroId");

-- CreateIndex
CREATE UNIQUE INDEX "ResultadoParametro_medicionId_parametroId_key" ON "ResultadoParametro"("medicionId", "parametroId");

-- CreateIndex
CREATE UNIQUE INDEX "AlertaPiscina_claveAbierta_key" ON "AlertaPiscina"("claveAbierta");

-- CreateIndex
CREATE INDEX "AlertaPiscina_piscinaId_estado_idx" ON "AlertaPiscina"("piscinaId", "estado");

-- CreateIndex
CREATE INDEX "AlertaPiscina_empresaId_estado_idx" ON "AlertaPiscina"("empresaId", "estado");

-- CreateIndex
CREATE UNIQUE INDEX "ProductoQuimico_insumoId_key" ON "ProductoQuimico"("insumoId");

-- CreateIndex
CREATE INDEX "ProductoQuimico_empresaId_activo_idx" ON "ProductoQuimico"("empresaId", "activo");

-- CreateIndex
CREATE UNIQUE INDEX "IncompatibilidadQuimica_productoId_incompatibleConId_key" ON "IncompatibilidadQuimica"("productoId", "incompatibleConId");

-- CreateIndex
CREATE INDEX "FormulaDosificacion_parametroId_estado_idx" ON "FormulaDosificacion"("parametroId", "estado");

-- CreateIndex
CREATE UNIQUE INDEX "FormulaDosificacion_productoId_parametroId_version_key" ON "FormulaDosificacion"("productoId", "parametroId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "TratamientoPiscina_tareaId_key" ON "TratamientoPiscina"("tareaId");

-- CreateIndex
CREATE INDEX "TratamientoPiscina_piscinaId_estado_idx" ON "TratamientoPiscina"("piscinaId", "estado");

-- CreateIndex
CREATE INDEX "TratamientoPiscina_alertaId_idx" ON "TratamientoPiscina"("alertaId");

-- CreateIndex
CREATE INDEX "TratamientoPiscina_empresaId_estado_idx" ON "TratamientoPiscina"("empresaId", "estado");

-- CreateIndex
CREATE INDEX "ResultadoLaboratorio_piscinaId_fechaMuestra_idx" ON "ResultadoLaboratorio"("piscinaId", "fechaMuestra");

-- CreateIndex
CREATE INDEX "PiscinaEstadoHistorial_piscinaId_creadoEn_idx" ON "PiscinaEstadoHistorial"("piscinaId", "creadoEn");

-- CreateIndex
CREATE INDEX "_PiscinaOperarios_B_index" ON "_PiscinaOperarios"("B");

-- AddForeignKey
ALTER TABLE "Piscina" ADD CONSTRAINT "Piscina_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Piscina" ADD CONSTRAINT "Piscina_conjuntoId_fkey" FOREIGN KEY ("conjuntoId") REFERENCES "Conjunto"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Piscina" ADD CONSTRAINT "Piscina_elementoId_fkey" FOREIGN KEY ("elementoId") REFERENCES "Elemento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Piscina" ADD CONSTRAINT "Piscina_supervisorId_fkey" FOREIGN KEY ("supervisorId") REFERENCES "Supervisor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PiscinaZona" ADD CONSTRAINT "PiscinaZona_piscinaId_fkey" FOREIGN KEY ("piscinaId") REFERENCES "Piscina"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParametroAgua" ADD CONSTRAINT "ParametroAgua_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RangoParametroVersion" ADD CONSTRAINT "RangoParametroVersion_parametroId_fkey" FOREIGN KEY ("parametroId") REFERENCES "ParametroAgua"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PiscinaParametroConfig" ADD CONSTRAINT "PiscinaParametroConfig_piscinaId_fkey" FOREIGN KEY ("piscinaId") REFERENCES "Piscina"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PiscinaParametroConfig" ADD CONSTRAINT "PiscinaParametroConfig_parametroId_fkey" FOREIGN KEY ("parametroId") REFERENCES "ParametroAgua"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicionPiscina" ADD CONSTRAINT "MedicionPiscina_piscinaId_fkey" FOREIGN KEY ("piscinaId") REFERENCES "Piscina"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultadoParametro" ADD CONSTRAINT "ResultadoParametro_medicionId_fkey" FOREIGN KEY ("medicionId") REFERENCES "MedicionPiscina"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultadoParametro" ADD CONSTRAINT "ResultadoParametro_parametroId_fkey" FOREIGN KEY ("parametroId") REFERENCES "ParametroAgua"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultadoParametro" ADD CONSTRAINT "ResultadoParametro_rangoVersionId_fkey" FOREIGN KEY ("rangoVersionId") REFERENCES "RangoParametroVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertaPiscina" ADD CONSTRAINT "AlertaPiscina_piscinaId_fkey" FOREIGN KEY ("piscinaId") REFERENCES "Piscina"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertaPiscina" ADD CONSTRAINT "AlertaPiscina_parametroId_fkey" FOREIGN KEY ("parametroId") REFERENCES "ParametroAgua"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductoQuimico" ADD CONSTRAINT "ProductoQuimico_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("nit") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductoQuimico" ADD CONSTRAINT "ProductoQuimico_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncompatibilidadQuimica" ADD CONSTRAINT "IncompatibilidadQuimica_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "ProductoQuimico"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncompatibilidadQuimica" ADD CONSTRAINT "IncompatibilidadQuimica_incompatibleConId_fkey" FOREIGN KEY ("incompatibleConId") REFERENCES "ProductoQuimico"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormulaDosificacion" ADD CONSTRAINT "FormulaDosificacion_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "ProductoQuimico"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormulaDosificacion" ADD CONSTRAINT "FormulaDosificacion_parametroId_fkey" FOREIGN KEY ("parametroId") REFERENCES "ParametroAgua"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TratamientoPiscina" ADD CONSTRAINT "TratamientoPiscina_piscinaId_fkey" FOREIGN KEY ("piscinaId") REFERENCES "Piscina"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TratamientoPiscina" ADD CONSTRAINT "TratamientoPiscina_alertaId_fkey" FOREIGN KEY ("alertaId") REFERENCES "AlertaPiscina"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TratamientoPiscina" ADD CONSTRAINT "TratamientoPiscina_parametroId_fkey" FOREIGN KEY ("parametroId") REFERENCES "ParametroAgua"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TratamientoPiscina" ADD CONSTRAINT "TratamientoPiscina_tareaId_fkey" FOREIGN KEY ("tareaId") REFERENCES "Tarea"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TratamientoPiscina" ADD CONSTRAINT "TratamientoPiscina_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "ProductoQuimico"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TratamientoPiscina" ADD CONSTRAINT "TratamientoPiscina_formulaId_fkey" FOREIGN KEY ("formulaId") REFERENCES "FormulaDosificacion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultadoLaboratorio" ADD CONSTRAINT "ResultadoLaboratorio_piscinaId_fkey" FOREIGN KEY ("piscinaId") REFERENCES "Piscina"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PiscinaEstadoHistorial" ADD CONSTRAINT "PiscinaEstadoHistorial_piscinaId_fkey" FOREIGN KEY ("piscinaId") REFERENCES "Piscina"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_PiscinaOperarios" ADD CONSTRAINT "_PiscinaOperarios_A_fkey" FOREIGN KEY ("A") REFERENCES "Operario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_PiscinaOperarios" ADD CONSTRAINT "_PiscinaOperarios_B_fkey" FOREIGN KEY ("B") REFERENCES "Piscina"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Restricciones que Prisma no modela.
ALTER TABLE "PiscinaParametroConfig" ADD CONSTRAINT "PiscinaParametroConfig_frecuencia_check" CHECK ("frecuenciaHoras" > 0);
ALTER TABLE "FormulaDosificacion" ADD CONSTRAINT "FormulaDosificacion_referencias_check" CHECK ("dosisReferencia" > 0 AND "volumenReferenciaM3" > 0 AND "cambioReferencia" > 0);
ALTER TABLE "FormulaDosificacion" ADD CONSTRAINT "FormulaDosificacion_direccion_check" CHECK ("direccion" IN ('SUBIR', 'BAJAR'));
ALTER TABLE "ResultadoParametro" ADD CONSTRAINT "ResultadoParametro_valor_check" CHECK (("estadoDato" = 'MEDIDO') = ("valor" IS NOT NULL));
ALTER TABLE "IncompatibilidadQuimica" ADD CONSTRAINT "IncompatibilidadQuimica_distintos_check" CHECK ("productoId" <> "incompatibleConId");
