// src/utils/archivosModulo.ts
//
// Sube a Drive los archivos de los módulos Piscinas y Comercial (fotos de
// mediciones, informes de laboratorio, soportes de aprobación...) dentro de la
// carpeta del conjunto, en una subcarpeta fija por tipo. Usa el mismo helper
// que las evidencias de tareas y borra el temporal que dejó multer.
import fs from "fs/promises";

import { buildEvidenciaFileName, uploadEvidenciaToDrive } from "./drive_evidencias";

export async function subirArchivosModulo(params: {
  archivos: Express.Multer.File[];
  conjuntoNit: string;
  conjuntoNombre?: string;
  actor: { id: string; rol: string };
  subcarpeta: string;
}): Promise<string[]> {
  const urls: string[] = [];
  const ahora = new Date();
  try {
    for (const [indice, archivo] of params.archivos.entries()) {
      if (!archivo.path) continue;
      const url = await uploadEvidenciaToDrive({
        filePath: archivo.path,
        fileName: buildEvidenciaFileName({
          subidoPor: params.actor.id,
          rol: params.actor.rol,
          fecha: ahora,
          originalName: archivo.originalname,
          indice: indice + 1,
        }),
        mimeType: archivo.mimetype,
        conjuntoNit: params.conjuntoNit,
        conjuntoNombre: params.conjuntoNombre,
        fecha: ahora,
        subcarpeta: params.subcarpeta,
      });
      urls.push(url);
    }
    return urls;
  } finally {
    await Promise.all(
      params.archivos.map((a) => (a.path ? fs.unlink(a.path).catch(() => undefined) : Promise.resolve())),
    );
  }
}
