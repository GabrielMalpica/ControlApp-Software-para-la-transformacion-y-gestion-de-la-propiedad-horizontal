-- CreateTable
CREATE TABLE "CostoInsumo" (
    "insumoId" INTEGER NOT NULL,
    "empresaId" TEXT NOT NULL,
    "costoUnitario" DECIMAL(14,2) NOT NULL,
    "nota" TEXT,
    "actualizadoPorId" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostoInsumo_pkey" PRIMARY KEY ("insumoId")
);

-- CreateIndex
CREATE INDEX "CostoInsumo_empresaId_idx" ON "CostoInsumo"("empresaId");

-- AddForeignKey
ALTER TABLE "CostoInsumo" ADD CONSTRAINT "CostoInsumo_insumoId_fkey" FOREIGN KEY ("insumoId") REFERENCES "Insumo"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Un costo nunca es negativo.
ALTER TABLE "CostoInsumo" ADD CONSTRAINT "CostoInsumo_costo_no_negativo" CHECK ("costoUnitario" >= 0);
