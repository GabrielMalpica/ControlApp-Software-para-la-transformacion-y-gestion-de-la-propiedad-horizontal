# pdf.js 4.10.38 (visor de PDF de la app web)

Copia sin cambios de `pdfjs-dist@4.10.38` (npm, licencia Apache-2.0, ver `LICENSE`), compilación **legacy**
(funciona en navegadores algo viejos, como Safari de iPad). La usa
`lib/widgets/archivos/renderizador_pdf_web.dart`, que la carga solo al abrir el primer PDF.

- Paquete: `https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-4.10.38.tgz`
  (`sha512-/Y3fcFrXEAsMjJXeL9J8+ZG9U01LbuWaYypvDW2ycW1jL269L3js3DVBjDJ0Up9Np1uqDXsDrRihHANhZOlwdQ==`, verificado al
  copiar el 2026-12-03).
- `pdf.min.mjs` ← `legacy/build/pdf.min.mjs`
  (sha256 `44ec6f011027ee77791386b66c14876a5fc29e20bf0433c07c6726fff7212b72`).
- `pdf.worker.min.mjs` ← `legacy/build/pdf.worker.min.mjs`
  (sha256 `bd88805178a26c729db8c0107a5b630cb900ec070f4d8c7529a3e45530afd41d`).
- `standard_fonts/` ← `standard_fonts/` (fuentes para PDF que no traen las suyas; licencias Foxit y Liberation
  incluidas).

Reglas:

- Nunca bajar de 4.2.67 (CVE-2024-4367). Para actualizar: bajar el paquete del registro de npm, verificar su
  `integrity`, copiar los mismos archivos a una carpeta nueva `web/pdfjs/<versión>/`, cambiar `versionPdfJs` en
  `renderizador_pdf_web.dart`, borrar la carpeta vieja y actualizar este archivo.
- Se abre con `isEvalSupported: false`: la Content-Security-Policy no permite `eval` (ver
  `docs/actualizacion-web.md`).
- Hostinger debe servir `.mjs` como JavaScript (`AddType text/javascript .mjs` en `web/.htaccess`).
- No usar `Printing.raster`/`PdfPreview` en la web: `printing` usa `eval` y baja pdf.js 3.2.146 de unpkg.
