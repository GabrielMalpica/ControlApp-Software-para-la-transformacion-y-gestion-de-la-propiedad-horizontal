# Convenciones de caché, pooling y peticiones

Este documento complementa `AGENTS.md`. Las fuentes de verdad son
`contorlapp_backend/src/services/RedisService.ts`, `contorlapp_backend/src/db/prisma.ts`,
`contorlapp_backend/src/index.ts` y `contorlapp_backend/src/routes/Rutas.ts`.

## Redis y degradación controlada

`RedisService.ts` crea un único cliente lazy de `ioredis` desde `REDIS_URL`. Usa timeout corto, no
encola operaciones mientras está desconectado y no rompe una respuesta de negocio si Redis falla.
Con Redis disponible, Redis es la fuente de caché para que la invalidación sea coherente entre
réplicas. Sin Redis se usa memoria local con el mismo TTL:

- el caché sigue funcionando dentro de un proceso;
- los rate limits pasan a ser por proceso, no globales;
- la revocación JWT pasa a ser local y no se comparte entre réplicas.

Por eso `REDIS_URL` es obligatorio operacionalmente al desplegar más de una réplica, aunque el código
tolere su ausencia para desarrollo y continuidad degradada.

`cached(key, ttl, loader)` implementa cache-aside y reúne cargas concurrentes de la misma clave
dentro del proceso para evitar stampedes. Los valores se serializan como JSON. Las claves actuales
son:

| Clave | TTL | Contenido / invalidación |
| --- | ---: | --- |
| `commerce:catalogo:productos:v1` | 60 s | Todos los productos WooCommerce; expira por TTL. |
| `commerce:catalogo:categorias:v1` | 60 s | Categorías; expira por TTL. |
| `commerce:catalogo:listado:v1:<filtros>` | 60 s | Página filtrada completa; expira por TTL. |
| `commerce:catalogo:producto:v1:<id>` | 60 s | Detalle de producto; expira por TTL. |
| `commerce:disponibilidad:v1:<id>:<fecha>:<turno>` | 30 s | Disponibilidad; se invalida al crear un pedido de servicio. |
| `commerce:disponibilidad:v1:<id>:<fecha>:todos` | 30 s | Resumen del día; se invalida junto con el turno. |
| `ratelimit:<nivel>:<identidad>` | ventana | Contador atómico con `INCR` + `PEXPIRE`. |
| `auth:revoked:<jti>` | vida restante del JWT | Blacklist de tokens; expira automáticamente. |
| `empresa:usuario:v1:<userId>:<rol>` | 60 s | `empresaId` resuelto para el usuario autenticado; expira por TTL (no cambia en caliente). |
| `permisos:rol:v1:<empresaId>:<rol>` | 60 s | Permisos efectivos del rol; se invalida en `replacePermissionMatrix`. |
| `geo:direccion:v1:<lat>,<lng>` | 30 días | Calle, barrio y ciudad de un punto GPS (4 decimales ≈ 11 m) para la marca de agua de las evidencias; viene de OpenStreetMap y expira por TTL. |
| `reporte:conjuntos:v1:<empresaId>` | 45 s | Lista de `conjuntoId` de la empresa, usada para acotar `soloPublicadas` a un `conjuntoId: { in: [...] }` en vez de un filtro por relación; expira por TTL. |

No se deben hacer borrados por wildcard en el camino de una petición. Las mutaciones conocen y
eliminan claves exactas con `cacheDelete`; los datos administrados fuera de ControlApp, como el
catálogo WooCommerce, se refrescan por TTL corto.

Ejemplo para añadir una clave:

```ts
import { cacheDelete, cached } from "./RedisService";

const key = `empresa:resumen:v1:${empresaId}`;
const resumen = await cached(key, 45, () => cargarResumenDesdePrisma(empresaId));

// Después de una mutación confirmada:
await cacheDelete(key);
```

La clave incluye dominio, versión y todo dato que cambie el resultado. Nunca incluye tokens,
contraseñas ni PII innecesaria. Un cambio incompatible de estructura incrementa `v1` a `v2`.

## Pooling de PostgreSQL y Prisma

`src/db/prisma.ts` conserva un solo `PrismaClient` por proceso. `DATABASE_URL` configura
`connection_limit=10&pool_timeout=20`; el límite debe multiplicarse por el número máximo de réplicas
antes de compararlo con las conexiones disponibles en Railway.

Para PgBouncer en Railway:

1. usar el host/puerto del pooler;
2. configurar PgBouncer en modo `transaction`;
3. agregar `pgbouncer=true` a la query de `DATABASE_URL` junto con los límites;
4. mantener las migraciones en un proceso de despliegue único y probar cualquier operación que
   dependa de sesión o prepared statements.

No se crea un cliente Prisma por request, controller, servicio ni cron.

## Rate limiting por nivel

El limitador global de `src/index.ts` permanece en 300 solicitudes cada 15 minutos por IP. Los
limitadores distribuidos usan Redis y responden `429` con `Retry-After`:

| Operación | Límite |
| --- | ---: |
| Login por IP | 5/minuto |
| Login por correo normalizado | 3/minuto |
| Recuperar contraseña por IP + correo | 3/15 minutos |
| Catálogo público por IP | 60/minuto |
| Upload multipart por usuario/IP | 20/15 minutos |
| Mutaciones sensibles de comercio por usuario/IP | 20/15 minutos |
| Creación de pedidos por usuario/IP | 12/10 minutos |

Una ruta sensible nueva debe conservar el límite global y añadir un nivel específico cuando su
costo, posibilidad de fuerza bruta o efecto de escritura lo justifique. La identidad del contador
debe provenir del JWT cuando la autenticación ya se ejecutó; nunca de un header de tenant enviado por
el cliente.

## Patrones anti N+1

No se consulta Prisma dentro de un loop por fila. Primero se recogen IDs/correos únicos, después se
hace una consulta con `in` (o un `groupBy` cuando solo se necesitan agregados), y finalmente se arma
un `Map` en memoria.

- `CronogramaServices.sugerirOperarios` carga las tareas de todos los operarios candidatos de una
  vez y agrupa por `operarioId`.
- `ConjuntoCargaMasivaService.planearOperarios` resuelve IDs y correos en dos consultas masivas y
  reutiliza mapas para cada fila.
- Para conjuntos de consultas independientes y acotadas se permite `Promise.all`, como en
  `ReporteService`; no debe usarse para ocultar un fan-out sin límite.

Toda optimización debe preservar el scope de `empresaId`/`conjuntoId`, seleccionar solo las columnas
necesarias y contar con una prueba que compruebe el número constante de consultas cuando sea
posible.

