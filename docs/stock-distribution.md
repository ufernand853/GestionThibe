# Distribución por caja

La pantalla **Distribución por caja** (`/shopify/distribution`) permite guardar parámetros de stock online por grupo y personalizarlos por artículo. También se puede abrir desde Grupos o desde Catálogo online.

## Regla vigente

La prioridad es artículo, grupo directo y luego el grupo padre más cercano que tenga una configuración. Una configuración propia reemplaza la regla completa. **Personalizar** copia los valores vigentes al editor; **Volver a heredar** elimina la excepción vigente y conserva sus versiones anteriores.

Se guardan el modo Simple, Por escala o Manual; las unidades por caja; el margen de seguridad por variante; el umbral de alerta y, para el modo Por escala, las unidades de cada combinación de color y talle. Se admite una dimensión vacía si el producto solo tiene color o solo talle. La escala debe sumar exactamente las unidades por caja y no puede repetir combinaciones. El máximo es 50 combinaciones.

Los cambios se protegen con una revisión: dos personas que editen la misma regla no se sobrescriben silenciosamente. Cada guardado o restauración de herencia conserva una copia con fecha, usuario y revisión.

## Simulación

- Simple: cajas cerradas × unidades por caja + unidades sueltas.
- Por escala: cajas cerradas × unidades de esa variante por caja + sueltas de esa variante.
- Manual: solo unidades contadas por variante; las cajas cerradas no generan disponibilidad. Una variante sin contar queda en cero.

La cantidad publicable simulada es `max(0, unidades calculadas - margen)`. Se muestra alerta si esa cantidad es menor o igual al umbral configurado. El simulador usa cantidades ingresadas por el usuario; no lee ni modifica stock real.

## Uso en el catálogo online

En **Calcular por escala de caja**, **Buscar escala guardada** obtiene la regla propia o heredada. Se puede elegir una versión anterior para una presentación anterior y cargarla con **Usar esta escala**. Los colores, talles y unidades por caja deben coincidir con el artículo del catálogo. Se conservan los IDs y SKU existentes.

Cargar la escala completa el formulario. **Aplicar al saldo online** y el guardado del catálogo siguen el circuito existente. El cálculo usa unidades físicas por variante; el margen y el umbral de esta pantalla se usan en la simulación y no se aplican automáticamente al envío existente a Shopify.

Guardar parámetros no cambia el campo unidades por caja de Artículos, no redistribuye saldos anteriores y no envía inventario a Shopify. Las versiones conservan las distintas presentaciones; todavía no existe una asignación automática de versión a cada lote físico ni una contabilidad nueva de cajas abiertas. Las ventas y cancelaciones siguen los mecanismos existentes de la aplicación.

## Permisos

Consultar y simular requieren `items.read`. Guardar o volver a heredar requiere `items.write` y que el usuario tenga habilitada la modificación de cantidades. Los cambios se registran en auditoría.

## API

- `GET /api/stock-distribution/groups/:id` y `GET /api/stock-distribution/items/:id`: configuración propia, heredada, efectiva e historial.
- `PUT /api/stock-distribution/:scope/:id`: `{config, expectedRevision}`.
- `POST /api/stock-distribution/:scope/:id/reset`: `{expectedRevision}`.
- `POST /api/stock-distribution/preview`: `{config, closedBoxes, looseUnits}`.

`scope` es `groups` o `items`. Cada fila de escala contiene `{color, size, units}`. Cada fila de unidades sueltas agrega `counted`, que permite identificar variantes aún sin contar.
