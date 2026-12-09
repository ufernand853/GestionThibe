# Alertas después de reponer cajas

`boxStockSince` registra desde cuándo el artículo tiene cajas en depósitos no locales. Un paso de cero a cajas disponibles inicia el período; agregar cajas cuando ya había stock o trasladarlas entre esos depósitos conserva la fecha. Cuando se agotan las cajas, se limpia. Las unidades sueltas y los locales no participan.

La alerta de 30 días toma la fecha posterior entre el último retiro y `boxStockSince`. El seguimiento se aplica al alta, edición, recuento y ejecución de movimientos. Las fechas de actualización de precio, descripción o fotos no representan reposiciones.

## Recuperación automática de artículos existentes

El Resumen y las alertas consultan `/items?includeBoxStockSince=true`. Cuando falta una fecha guardada, la API recupera por lotes el historial de movimientos ejecutados y cambios de stock auditados. La fecha se utiliza en la respuesta sin modificar documentos ni exigir ejecutar un script manual para visualizarla.

Una fecha de reposición comprobada ajusta el plazo; cuando el historial es insuficiente, se conserva el cálculo anterior desde el último retiro o, si nunca tuvo retiros, desde el alta. No se sustituye esa referencia por la fecha de edición ni por una entrada que solo coincida con el saldo actual. El listado conserva su selección, orden y texto «artículos sin retiros durante 30+ días», sin agregar artículos recientes a una categoría de pendientes. El buscador se conserva dentro del listado; la tarjeta del Resumen abre el listado al hacer clic.

Una auditoría consistente de cero a cajas disponibles confirma directamente la reposición. Si la fecha se deduce de movimientos, además debe coincidir la reconstrucción con una auditoría de saldo anterior independiente. Sin esa comprobación, el sistema conserva la referencia anterior para evitar reinicios y exclusiones basados en historiales incompletos.

Las auditorías de edición también guardan una fotografía del stock aunque no cambien cantidades. Una fotografía explícita de stock cero sirve para confirmar que el artículo estaba agotado antes de un ingreso posterior. Esa edición no se considera una reposición: el plazo comienza en la ejecución del ingreso. Un stock ausente no equivale a stock cero, y una edición con stock positivo nunca reinicia por sí sola el plazo.

## Guardar fechas históricas de forma opcional

La herramienta manual permite persistir fechas reconstruibles, aunque no es necesaria para la recuperación automática al consultar las alertas.

Desde `backend`, con el código nuevo y la misma configuración MongoDB del backend, ejecutar primero:

```sh
node scripts/backfill-box-stock-since.js
```

La simulación propone fechas sin guardar `boxStockSince`. Reconstruye hacia atrás desde el saldo actual con movimientos ejecutados y cambios de stock auditados. Solo propone una fecha al encontrar un paso de cero a cajas disponibles con saldos consistentes. No reemplaza fechas ya guardadas.

Revisar el resultado y, para guardar las fechas reconstruibles:

```sh
node scripts/backfill-box-stock-since.js --apply
```

Los casos sin evidencia suficiente quedan sin modificar y se informa el motivo. Las auditorías históricas identifican ubicaciones por nombre; nombres duplicados, ubicaciones renombradas, saldos inconsistentes y cambios simultáneos sin orden conocido impiden reconstruir la fecha. La reconstrucción usa la clasificación actual de depósitos/locales: revisar especialmente los artículos de ubicaciones cuyo tipo o condición de local cambió, porque no hay historial de esas reclasificaciones.

Si se decide comenzar a observar los artículos sin historial desde una fecha explícita, se puede proporcionar una referencia con hora y zona horaria. Por ejemplo, si esa fecha ya pasó:

```sh
node scripts/backfill-box-stock-since.js --unknown-since 2026-12-08T12:00:00-03:00
node scripts/backfill-box-stock-since.js --unknown-since 2026-12-08T12:00:00-03:00 --apply
```

Esta opción usa la fecha indicada solo para casos no reconstruibles con cajas disponibles; no recupera una fecha histórica. No admite fechas futuras ni aplica una referencia anterior a la creación del artículo. La primera ejecución permite revisar la propuesta antes de guardar.

El guardado compara `updatedAt` y que `boxStockSince` siga vacío para omitir artículos que cambien durante la revisión. No altera `updatedAt`, cantidades ni fechas ya reconstruidas. Repetir la simulación después de guardar permite revisar los casos todavía pendientes.

En LinsseApps, ejecutar como `adminuser` desde `/home/adminuser/gestionthibe/backend`, preservando la configuración local de `backend/src/db.js` según `AGENTS.md`. El script utiliza esa conexión y las variables existentes; no pasar credenciales como argumentos ni agregarlas al registro de cambios.
