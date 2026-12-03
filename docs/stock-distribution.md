# Distribución por caja

La pantalla **Distribución por caja** (`/shopify/distribution`) permite guardar parámetros de stock online por grupo y personalizarlos por artículo. También se puede abrir desde Grupos o desde Catálogo online.

## Regla vigente

La prioridad es artículo, grupo directo y luego el grupo padre más cercano que tenga una configuración. Una configuración propia reemplaza la regla completa. **Personalizar** copia los valores vigentes al editor; **Volver a heredar** elimina la excepción vigente y conserva sus versiones anteriores.

Se guardan el modo Simple, Por escala o Manual; las unidades por caja; el margen de seguridad por variante; el umbral de alerta y, para el modo Por escala, las unidades de cada combinación de color y talle. Se admite una dimensión vacía si el producto solo tiene color o solo talle. La escala debe sumar exactamente las unidades por caja y no puede repetir combinaciones. El máximo es 50 combinaciones.

Al crear una configuración por artículo sin escala guardada, la matriz propone los colores y talles de la ficha usando las mismas combinaciones del catálogo online. Las celdas nuevas comienzan en cero: el contenido de la caja debe completarse antes de guardar. Una escala propia o heredada conserva sus cantidades. **Traer colores y talles** permite agregar opciones de la ficha a una matriz existente, manteniendo sus combinaciones y cantidades anteriores; si la unión supera 50 combinaciones se conserva la matriz sin cambios. Si la ficha no tiene opciones, se pueden completar manualmente.

Las opciones detectadas se muestran también cuando el modo elegido es Simple. Si hay varias combinaciones, **Distribuir por colores y talles** permite pasar al editor Por escala sin guardar automáticamente. Una configuración nueva sin regla efectiva propone Por escala cuando detecta más de una combinación; las reglas existentes o heredadas conservan su modo. Las unidades por caja de la ficha se proponen en una configuración nueva con el campo vacío. Si una regla guardada tiene otro valor, se muestra la diferencia y el botón **Usar [cantidad] de la ficha**, sin reemplazar lo guardado ni lo que el usuario haya escrito.

Los cambios se protegen con una revisión: dos personas que editen la misma regla no se sobrescriben silenciosamente. Cada guardado o restauración de herencia conserva una copia con fecha, usuario y revisión.

## Simulación

- Simple: cajas cerradas × unidades por caja + unidades sueltas.
- Por escala: cajas cerradas × unidades de esa variante por caja + sueltas de esa variante.
- Manual: solo unidades contadas por variante; las cajas cerradas no generan disponibilidad. Una variante sin contar queda en cero.

La cantidad publicable simulada es `max(0, unidades calculadas - margen)`. Se muestra alerta si esa cantidad es menor o igual al umbral configurado. El simulador usa cantidades de prueba, que se pueden ingresar a mano o traer del stock del artículo. Simular no modifica stock real.

## Stock actual por artículo

Al elegir un artículo aparece su stock registrado por ubicación: cajas, unidades sueltas y equivalente en unidades cuando la ficha tiene unidades por caja. La consulta es independiente de la regla: también se puede revisar un artículo que todavía no tenga distribución configurada. **Actualizar stock** consulta nuevamente sin descartar la edición de parámetros ni las cantidades ya ingresadas en el simulador.

**Usar stock de [depósito]** reemplaza las cantidades de prueba con las de ese depósito. Solo se pueden usar depósitos activos que no sean locales; los locales, ubicaciones externas, inactivas o desconocidas se muestran como información. En Simple se traen cajas y sueltas. En Por escala se traen las cajas, y las sueltas agregadas quedan como referencia para contarlas por color y talle. En Manual se muestran las cajas pendientes de contar, sin asignar cantidades ni marcar variantes como contadas.

Antes de utilizar cajas en Simple o Por escala, deben coincidir las unidades por caja de la ficha y de la regla. Si ese dato falta o difiere, hay que revisar la presentación. El stock registrado no distingue cajas abiertas y cerradas ni lotes: el usuario debe verificar que las cajas que va a simular estén cerradas y correspondan a la escala elegida. Las solicitudes pendientes todavía no descontadas no se restan de esta consulta; las cantidades registradas no representan un saldo disponible con reservas descontadas.

## Uso en el catálogo online

Dentro de **Stock para la tienda online** aparece **Stock actual del artículo**, incluso con un producto simple o sin cajas. La consulta y **Actualizar stock** renuevan las existencias disponibles para importar, sin cambiar las cantidades ya preparadas ni el origen elegido. En modelos anteriores con varios orígenes se consulta una vez cada artículo físico.

### Existencias de locales y unidades sueltas

El catálogo admite stock de depósitos y locales activos, tanto cajas como unidades sueltas. **Traer stock de [ubicación]** permite usar un origen que tenga únicamente unidades; no necesita cajas ni una escala por caja para cargar cantidades por variante. En cada origen se muestran cajas, sueltas y el total conocido disponible. Si falta la presentación de una caja, sus unidades no se infieren: se pueden usar las sueltas registradas.

**Origen del stock** permite cambiar la ubicación que respalda un reparto conservando las cantidades ingresadas por color y talle. Por ejemplo, un reparto de 400 unidades puede respaldarse con un local que tenga 579 sueltas, aunque un depósito tenga solo 288 unidades en cajas. La asignación al depósito con 288 sigue limitada a ese saldo: cambiar el origen es una acción explícita. Un mismo artículo y ubicación no se pueden importar dos veces.

La validación al guardar y enviar usa el stock actual de cada ubicación, contando cajas convertibles más sueltas una sola vez. También controla el total del artículo incluyendo conteos manuales anteriores sin origen. Las existencias de otros locales no aumentan el presupuesto de una ubicación seleccionada. Los locales y depósitos inactivos o eliminados no respaldan nuevas cantidades. Consultar y repartir no descuenta stock físico.

Al traer cajas con al menos dos variantes, **Calcular por escala de caja** queda abierto y consulta automáticamente la regla efectiva propia o heredada. Si es compatible, completa la escala y muestra las unidades calculadas por variante con las cajas registradas como cantidad inicial. El usuario debe verificar cuáles están cerradas y corresponden a la presentación. Las cantidades que se estén editando manualmente se conservan si la consulta automática termina después de la edición. Este cálculo todavía no reemplaza el saldo online: se debe pulsar **Aplicar al saldo online**.

**Buscar escala guardada** permite actualizar la consulta o elegir una versión anterior y cargarla explícitamente con **Usar esta escala**. Los colores, talles y unidades por caja deben coincidir con el artículo del catálogo. Se conservan los IDs y SKU existentes.

Cargar la escala completa el formulario. **Aplicar al saldo online** y el guardado del catálogo siguen el circuito existente. El cálculo usa unidades físicas por variante; el margen y el umbral de esta pantalla se usan en la simulación y no se aplican automáticamente al envío existente a Shopify.

Guardar parámetros no cambia el campo unidades por caja de Artículos, no redistribuye saldos anteriores y no envía inventario a Shopify. Las versiones conservan las distintas presentaciones; todavía no existe una asignación automática de versión a cada lote físico ni una contabilidad nueva de cajas abiertas. Las ventas y cancelaciones siguen los mecanismos existentes de la aplicación.

## Permisos

Consultar y simular requieren `items.read`. Guardar o volver a heredar requiere `items.write` y que el usuario tenga habilitada la modificación de cantidades. Los cambios se registran en auditoría.

## API

- `GET /api/stock-distribution/groups/:id` y `GET /api/stock-distribution/items/:id`: configuración propia, heredada, efectiva e historial.
- `GET /api/stock-distribution/items/:id/stock`: stock registrado del artículo por ubicación, presentación de la ficha y momento de consulta.
- `PUT /api/stock-distribution/:scope/:id`: `{config, expectedRevision}`.
- `POST /api/stock-distribution/:scope/:id/reset`: `{expectedRevision}`.
- `POST /api/stock-distribution/preview`: `{config, closedBoxes, looseUnits}`.

`scope` es `groups` o `items`. Cada fila de escala contiene `{color, size, units}`. Cada fila de unidades sueltas agrega `counted`, que permite identificar variantes aún sin contar.
