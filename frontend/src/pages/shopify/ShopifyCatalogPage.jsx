import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import useApi from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import ErrorMessage from '../../components/ErrorMessage.jsx';
import { API_ROOT_URL } from '../../utils/apiConfig.js';
import { fileToDataUrl } from '../../utils/fileToDataUrl.js';
import SavedDistributionScale from './SavedDistributionScale.jsx';
import CatalogArticleStock from './CatalogArticleStock.jsx';
import { sameCatalogVariantDraft, catalogStockRows, catalogAssignedUnits, catalogStockBudget,
  catalogStockBudgetErrors, importCatalogStock, changeCatalogStockOrigin } from '../../utils/catalogStock.js';

const endpoint = '/shopify/catalog';
const emptyModel = { code: '', title: '', variants: [], galleries: [], boxes: [] };
const colorKey = color => color.normalize('NFC').trim().toLocaleLowerCase('es');
const splitOptions = value => [...new Map(
  String(value || '').split(/[/\-–—]/).map(value => value.trim()).filter(Boolean).map(value => [colorKey(value), value])
).values()];
const photoUrl = source => /^(?:data:image\/|https:\/\/)/i.test(source) ? source : API_ROOT_URL + '/' + source.replace(/^\/+/, '');
const modelStatus = model => model.syncError ? 'Error de sincronización' : model.pending ? 'Pendiente de enviar' : 'Borrador sincronizado';

function principalArticleCode(model) {
  return model.principal?.code || (model.variants.length === 1 ? model.variants[0].item?.code : null);
}

async function openPrincipal(api, model, item) {
  const variants = await api.get(`${endpoint}/items/${item.id}/opening`);
  return {
    ...model,
    principal: item,
    code: item.sku,
    title: model.title || item.description,
    variants: variants.map(row => ({ ...row, item }))
  };
}

function OptionField({ variant, field, onChange }) {
  const label = field === 'color' ? 'Color' : 'Talle';
  return (
    <input
      aria-label={`${label} para ${variant.item?.sku || 'el artículo'}`}
      placeholder={`Sin ${label.toLowerCase()} cargado`}
      value={variant[field]}
      readOnly={Boolean(variant.sourceItemId)}
      onChange={event => onChange(event.target.value)}
    />
  );
}

function VariantEditor({ model, models, update, disabled }) {
  const api = useApi();
  const [search, setSearch] = useState('');
  const [items, setItems] = useState([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');

  async function findItems() {
    setSearching(true);
    setError('');
    try {
      setItems(await api.get(`${endpoint}/items?search=${encodeURIComponent(search.trim())}`));
    } catch (err) {
      setError(err.message);
    } finally {
      setSearching(false);
    }
  }

  const choosingProduct = !model.id && !model.principal;

  async function chooseProduct(item) {
    setError('');
    setSearching(true);
    try {
      const existing = models.find(saved => saved.principal?.id === item.id || saved.variants.some(row => row.itemId === item.id));
      const opening = existing || await openPrincipal(api, model, item);
      update(current => current === model ? opening : current);
      setSearch('');
      setItems([]);
    } catch (err) {
      setError(err.message);
    } finally {
      setSearching(false);
    }
  }

  async function expandRow(row) {
    setError('');
    if (model.boxes.some(box => box.quantities.some(quantity => quantity.itemId === row.itemId && quantity.units))) {
      setError('Antes de generar las variantes, dejá en 0 las unidades del SKU principal. Después podés repartirlas entre las variantes.');
      return;
    }
    setSearching(true);
    try {
      const options = new URLSearchParams({ color: row.color, size: row.size });
      const variants = await api.get(`${endpoint}/items/${row.itemId}/opening?${options}`);
      update(current => sameCatalogVariantDraft(current, model) ? ({
        ...current,
        principal: current.variants.find(variant => variant.itemId === row.itemId)?.item || row.item,
        code: row.item.sku,
        variants: current.variants.flatMap(variant => variant.itemId === row.itemId
          ? variants.map(generated => ({ ...generated, item: variant.item || row.item })) : [variant]),
        boxes: current.boxes.map(box => ({
          ...box, quantities: box.quantities.filter(quantity => quantity.itemId !== row.itemId)
        }))
      }) : current);
    } catch (err) {
      setError(err.message);
    } finally {
      setSearching(false);
    }
  }

  function changeVariant(itemId, field, value) {
    update(current => ({
      ...current,
      variants: current.variants.map(row => row.itemId === itemId ? { ...row, [field]: value } : row)
    }));
  }

  function removeVariant(itemId) {
    update(current => ({
      ...current,
      variants: current.variants.filter(row => row.itemId !== itemId),
      boxes: current.boxes
        .filter(box => !box.sourceKey || current.variants.some(row => row.itemId !== itemId &&
          box.sourceKey.startsWith((row.sourceItemId || row.itemId) + ':')))
        .map(box => ({ ...box, quantities: box.quantities.filter(row => row.itemId !== itemId) }))
    }));
  }

  function useSingleSku() {
    if (model.boxes.some(box => box.quantities.some(quantity => quantity.units))) {
      setError('Antes de usar un solo SKU, dejá en 0 las unidades asignadas a las variantes.');
      return;
    }
    setError('');
    update(current => ({
      ...current,
      variants: [{ itemId: current.principal.id, sku: current.principal.sku, item: current.principal, color: '', size: '' }],
      boxes: current.boxes.map(box => ({ ...box, quantities: [] })),
      galleries: current.galleries.length
        ? [{ color: '', images: [...new Set(current.galleries.flatMap(gallery => gallery.images))] }]
        : []
    }));
  }

  return (
    <section>
      <h3 id="catalogo-variantes">{choosingProduct ? 'Elegí un producto' : 'Variantes del producto'}</h3>
      {error && <ErrorMessage error={error} />}
      {choosingProduct ? (
        <>
          <p className="muted-text">Buscá el producto que querés preparar. Podés trabajar con otro después de guardar o cerrar este.</p>
          <div className="inline-actions">
            <label>
              Buscar por código, SKU o descripción
              <input value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                if (search.trim() && !searching) findItems();
              }} />
            </label>
            <button type="button" className="secondary-button" onClick={findItems} disabled={!search.trim() || searching}>Buscar</button>
          </div>
          {items.length > 0 && (
            <ul>
              {items.map(item => (
                <li key={item.id}>
                  <strong>SKU {item.sku}</strong> · Código {item.code} · {item.description}{' '}
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={disabled || searching}
                    onClick={() => chooseProduct(item)}
                  >
                    {item.linked ? 'Editar para Shopify' : 'Elegir producto'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <>
          <p className="muted-text">Completá solo las opciones que puede elegir el cliente. Para un producto simple o surtido, dejá color y talle vacíos.</p>
          {model.principal && model.variants.length > 0 && model.variants.every(row => row.sourceItemId) && (
            <button type="button" className="secondary-button" onClick={useSingleSku}>Usar solo el SKU original</button>
          )}
        </>
      )}
      {!choosingProduct && <div className="table-wrapper">
        <table>
          <thead><tr><th>SKU</th><th>Artículo</th><th>Color</th><th>Talle</th><th>Acción</th></tr></thead>
          <tbody>
            {model.variants.map(row => (
              <tr key={row.itemId}>
                <td>{row.sku || 'Artículo inexistente'}{row.sourceItemId ? ' (generado)' : ''}</td>
                <td>{row.item?.description}{row.item?.deleted ? ' (eliminado)' : ''}</td>
                <td><OptionField variant={row} field="color" onChange={value => changeVariant(row.itemId, 'color', value)} /></td>
                <td><OptionField variant={row} field="size" onChange={value => changeVariant(row.itemId, 'size', value)} /></td>
                <td>
                  <div className="inline-actions">
                    {row.item && !row.sourceItemId && (model.principal?.id === row.itemId || (!model.principal && model.variants.length === 1)) &&
                      [row.color, row.size].some(value => splitOptions(value).length > 1) && (
                        <button type="button" className="secondary-button" onClick={() => expandRow(row)} disabled={searching}>Generar variantes</button>
                    )}
                    <button type="button" className="secondary-button" onClick={() => removeVariant(row.itemId)}>Quitar</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </section>
  );
}

function colorsFor(variants) {
  const colors = new Map();
  for (const { color } of variants) {
    for (const part of splitOptions(color)) {
      if (!colors.has(colorKey(part))) colors.set(colorKey(part), part);
    }
  }
  if (variants.length && variants.every(row => !row.color.trim())) colors.set('', '');
  return colors;
}

function GalleryEditor({ model, update, onReading }) {
  const [error, setError] = useState('');
  function setPhoto(color, image) {
    update(current => ({
      ...current,
      galleries: [
        ...current.galleries.filter(gallery => colorKey(gallery.color) !== colorKey(color)),
        ...(image ? [{ color, images: [image] }] : [])
      ]
    }));
  }

  async function selectPhoto(color, event) {
    const [file] = event.target.files || [];
    event.target.value = '';
    if (!file) return;
    setError('');
    if (file.size > 5 * 1024 * 1024 || !/^image\/(?:jpeg|png|webp|gif)$/i.test(file.type)) {
      setError('Seleccioná una foto JPG, PNG, WebP o GIF de hasta 5 MB.');
      return;
    }
    onReading(true);
    try {
      setPhoto(color, await fileToDataUrl(file));
    } catch (err) {
      setError(err.message);
    } finally {
      onReading(false);
    }
  }

  return (
    <section>
      <h3>{colorsFor(model.variants).has('') ? 'Fotos del producto' : 'Fotos por color'}</h3>
      {error && <ErrorMessage error={error} />}
      <div className="image-preview-grid">
        {[...colorsFor(model.variants)].map(([key, color]) => {
          const photo = model.galleries.find(row => colorKey(row.color) === key)?.images[0];
          const choices = [...new Set(model.variants
            .filter(row => !key || splitOptions(row.color).some(part => colorKey(part) === key))
            .flatMap(row => row.item?.images || []))]
            .filter(image => /^https:\/\//i.test(image) || /^\/?uploads\/items\//i.test(image));
          return (
            <div key={key} className="image-preview-item catalog-color-photo">
              <strong>{color || 'Foto principal'}</strong>
              {photo ? <img src={photoUrl(photo)} alt={color ? `Foto del color ${color}` : 'Foto del producto'} /> : <span>Sin foto</span>}
              <label>
                Seleccionar foto
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={event => selectPhoto(color, event)} />
              </label>
              {choices.length > 0 && (
                <label>
                  Fotos del artículo
                  <select value="" onChange={event => setPhoto(color, event.target.value)}>
                    <option value="">Elegir foto existente</option>
                    {choices.map((image, index) => <option key={image} value={image}>Foto {index + 1}</option>)}
                  </select>
                </label>
              )}
              {photo && <button type="button" className="secondary-button" onClick={() => setPhoto(color, null)}>Quitar foto</button>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const maxBoxUnits = 1000000;

function ExistingStock({ model, update }) {
  const [error, setError] = useState('');
  const rows = catalogStockRows(model);

  function bringStock(sourceKey) {
    setError('');
    try {
      const next = importCatalogStock(model, sourceKey);
      update(current => current === model ? next : current);
    } catch (err) { setError(err.message); }
  }

  if (!rows.length) return <p className="muted-text">Los SKU vinculados no tienen stock registrado en ubicaciones activas.</p>;
  return (
    <div className="table-responsive">
      <ErrorMessage error={error} />
      <table className="data-table">
        <thead><tr><th>SKU</th><th>Ubicación</th><th>Cajas registradas</th><th>Unidades sueltas</th><th>Total disponible</th><th>Asignadas de este origen</th><th>Acción</th></tr></thead>
        <tbody>
          {rows.map(row => {
            const imported = model.boxes.some(box => box.sourceKey === row.sourceKey);
            const assigned = model.boxes.filter(box => box.sourceKey === row.sourceKey).reduce((sum, box) => sum + catalogAssignedUnits(box), 0);
            return (
              <tr key={row.sourceKey}>
                <td>{row.item?.sku || row.item?.code}</td>
                <td>{row.stock.locationName}{row.stock.isLocal ? ' · Local' : ''}</td>
                <td>{row.stock.boxes}</td>
                <td>{row.stock.units}</td>
                <td>{row.stock.availableUnits}{row.stock.boxes > 0 && !row.stock.boxesConvertible && <p className="muted-text">Las cajas no tienen conversión válida; se pueden usar solo las unidades sueltas.</p>}</td>
                <td>{assigned}</td>
                <td>
                  {imported ? 'Stock incorporado al modelo' : (
                    <button type="button" className="secondary-button" disabled={row.stock.availableUnits <= 0} onClick={() => bringStock(row.sourceKey)}>
                      Traer stock de {row.stock.locationName}
                    </button>
              )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function BoxScale({ box, variants, onApply }) {
  const [closedBoxes, setClosedBoxes] = useState(() => String(box.sourceBoxes ?? ''));
  const [scale, setScale] = useState({});
  const scaleEdited = useRef(false);
  const unitsPerBox = variants[0]?.item?.unitsPerBox;
  if (!Number.isSafeInteger(box.sourceBoxes) || box.sourceBoxes < 1 || !Number.isSafeInteger(unitsPerBox) || unitsPerBox < 1 || variants.length < 2) return null;

  const distribution = variants.map(row => ({ itemId: row.itemId, units: Number(scale[row.itemId] ?? 0) }));
  const total = distribution.reduce((sum, row) => sum + row.units, 0);
  const count = Number(closedBoxes);
  const valid = Number.isSafeInteger(count) && count >= 1 && count <= box.sourceBoxes &&
    total === unitsPerBox && distribution.every(row =>
      Number.isSafeInteger(row.units) && row.units >= 0 && row.units * count <= maxBoxUnits
    );

  return (
    <details open>
      <summary>Calcular por escala de caja</summary>
      <SavedDistributionScale variants={variants} unitsPerBox={unitsPerBox} autoLoad
        canAutoLoad={() => !scaleEdited.current} onLoad={next => {
          scaleEdited.current = true;
          setScale(next);
        }} />
      <label>
        Cajas cerradas con esta escala
        <input type="number" step="any" value={closedBoxes}
          onChange={event => setClosedBoxes(event.target.value)} />
      </label>
      <table className="data-table">
        <thead><tr><th>Color</th><th>Talle</th><th>Unidades por caja</th><th>Unidades calculadas</th></tr></thead>
        <tbody>
          {variants.map(row => (
            <tr key={row.itemId}>
              <td>{row.color}</td>
              <td>{row.size}</td>
              <td>
                <input type="number" className="quantity-input" step="any"
                  aria-label={`Unidades por caja de ${row.color}, talle ${row.size}`}
                  value={scale[row.itemId] ?? ''}
                  onChange={event => {
                    scaleEdited.current = true;
                    const value = event.target.value;
                    setScale(current => ({ ...current, [row.itemId]: value }));
                  }} />
              </td>
              <td>{valid ? Number(scale[row.itemId] ?? 0) * count : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>Unidades por caja asignadas {total} de {unitsPerBox}</p>
      {valid && <p role="status"><strong>Distribución calculada: {total * count} unidades</strong> en {count} caja(s). Revisá las filas antes de aplicar al saldo online.</p>}
      <button type="button" className="secondary-button" disabled={!valid} onClick={() => {
        onApply(distribution.map(row => ({ ...row, units: row.units * count })));
      }}>Aplicar al saldo online</button>
      <p className="muted-text">Reemplaza las cantidades de este grupo de cajas. Después podés ajustar el saldo para incluir las unidades sueltas contadas.</p>
    </details>
  );
}

function BoxEditor({ model, update }) {
  const [originError, setOriginError] = useState('');
  const missingOptions = ['color', 'size'].some(field =>
    model.variants.some(row => row[field].trim()) && model.variants.some(row => !row[field].trim())
  );
  const assigned = model.boxes.reduce((total, box) => total + box.quantities.reduce((sum, row) => sum + row.units, 0), 0);
  const stockRows = catalogStockRows(model);
  const hasSourceStock = stockRows.length > 0;
  const hasManualCount = model.boxes.some(box => !box.sourceKey);
  const manualVariants = model.variants;
  const canCountManually = manualVariants.length > 0;

  function changeUnits(index, itemId, value) {
    update(current => ({
      ...current,
      boxes: current.boxes.map((box, position) => position === index ? {
        ...box,
        quantities: [...box.quantities.filter(row => row.itemId !== itemId), { itemId, units: Number(value) }]
      } : box)
    }));
  }

  function addManualCount() {
    update(current => {
      if (current.boxes.some(box => !box.sourceKey)) return current;
      return { ...current, boxes: [...current.boxes, { label: 'Conteo manual', opened: false, quantities: [] }] };
    });
  }

  function changeOrigin(index, sourceKey) {
    setOriginError('');
    try {
      const next = changeCatalogStockOrigin(model, index, sourceKey);
      update(current => current === model ? next : current);
    } catch (err) { setOriginError(err.message); }
  }

  return (
    <section className="catalog-stock">
      <h3>Stock para la tienda online</h3>
      <p><strong>Solo cambia el saldo online.</strong> El stock de Artículos y de las sucursales queda igual.</p>
      <CatalogArticleStock model={model} update={update} />
      {missingOptions ? (
        <p><a href="#catalogo-variantes">Revisá las opciones de las variantes</a>. Si usás color o talle, completalo en todas las filas.</p>
      ) : null}
      {hasSourceStock ? (
        <>
          <h4>Stock registrado en GestionThibe</h4>
          <p className="muted-text">Elegí el origen del stock: podés usar cajas y unidades sueltas de depósitos o locales activos. Las cantidades de cada origen se controlan por separado.</p>
          <ExistingStock model={model} update={update} />
        </>
      ) : model.variants.length > 0 && (
        <p className="muted-text">
          Estos SKU no tienen stock registrado en ubicaciones activas. Podés guardar el modelo con stock cero.{' '}
          {canCountManually && 'Si ya contaste unidades para la web, usá Cargar unidades contadas; al guardar se valida el stock actual del artículo.'}
        </p>
      )}

      <h4>Unidades asignadas a la web · {assigned}</h4>
      <ErrorMessage error={originError} />
      {model.boxes.length > 0 && <p className="muted-text">Ingresá el total de unidades que querés ofrecer de cada variante. Si trajiste dos cajas de 12 y quedan 18 unidades, ingresá 18. Dejá 0 para las variantes que estén agotadas.</p>}
      {model.boxes.map((box, index) => {
        const budget = box.sourceKey ? catalogStockBudget(model, box, stockRows) : null;
        const sourceId = box.sourceKey?.split(':')[0];
        const originOptions = stockRows.filter(row => row.sourceId === sourceId);
        const variants = box.sourceKey
          ? model.variants.filter(row => box.sourceKey.startsWith((row.sourceItemId || row.itemId) + ':'))
          : model.variants.filter(row => manualVariants.includes(row) || box.quantities.some(quantity => quantity.itemId === row.itemId && quantity.units > 0));
        return (
          <fieldset key={index}>
            <legend>{box.label}{box.sourceKey ? box.sourceBoxes > 0
              ? ` · ${box.sourceBoxes} caja(s) y ${box.sourceUnits || 0} unidad(es) suelta(s) al incorporar`
              : ` · ${box.sourceUnits || 0} unidad(es) suelta(s) al incorporar` : ''}</legend>
            {box.sourceKey && <>
              <label>Origen del stock
                <select value={box.sourceKey} onChange={event => changeOrigin(index, event.target.value)} aria-label={`Origen del stock de ${box.label}`}>
                  {!originOptions.some(row => row.sourceKey === box.sourceKey) && <option value={box.sourceKey}>{box.label} · origen sin stock disponible</option>}
                  {originOptions.map(row => <option key={row.sourceKey} value={row.sourceKey} disabled={row.stock.availableUnits <= 0 || model.boxes.some((entry, position) => position !== index && entry.sourceKey === row.sourceKey)}>
                    {row.stock.locationName} · {row.stock.availableUnits} unidades disponibles
                  </option>)}
                </select>
              </label>
              <p>Asignadas de este origen: <strong>{budget.assigned}</strong> de <strong>{budget.availableUnits}</strong> unidades disponibles actualmente.</p>
              {budget.exceeded && <ErrorMessage error={`Asignaste ${budget.assigned} unidades y este origen tiene ${budget.availableUnits}. Elegí otro origen o ajustá las cantidades. Los valores ingresados se conservan.`} />}
              {(!box.sourceBoxes || box.sourceBoxes <= 0) && <p className="muted-text">Repartí las unidades disponibles entre las variantes según el conteo real. Las unidades sueltas no se distribuyen automáticamente por escala.</p>}
              {budget.source?.stock.boxes > 0 && !budget.source.stock.boxesConvertible && <p className="muted-text">Las cajas de este origen no tienen conversión válida; el presupuesto incluye solo unidades sueltas.</p>}
            </>}
            {box.sourceKey && box.sourceBoxes > 0 && !missingOptions && <BoxScale key={`${box.sourceKey}:${box.sourceBoxes}`} box={box} variants={variants} onApply={quantities => {
              update(current => ({
                ...current,
                boxes: current.boxes.map((entry, position) => position === index ? { ...entry, quantities } : entry)
              }));
            }} />}
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>SKU</th><th>Color</th><th>Talle</th><th>Unidades para la web</th></tr></thead>
                <tbody>
                  {variants.map(row => (
                    <tr key={row.itemId}>
                      <td>{row.sku}</td>
                      <td>{row.color || '—'}</td>
                      <td>{row.size || '—'}</td>
                      <td>
                        <input
                          type="number"
                          className="quantity-input"
                          min="0"
                          max={maxBoxUnits}
                          step="1"
                          placeholder="0"
                          aria-label={`Unidades para la web de ${row.sku} en ${box.label}`}
                          value={box.quantities.find(quantity => quantity.itemId === row.itemId)?.units ?? ''}
                          onChange={event => changeUnits(index, row.itemId, event.target.value)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {((box.sourceKey && box.sourceBoxes > 0) || box.opened) && (
              <details>
                <summary>Detalles de las cajas</summary>
                <label>
                  <input type="checkbox" checked={box.opened} onChange={event => {
                    const opened = event.target.checked;
                    update(current => ({
                      ...current, boxes: current.boxes.map((entry, position) => position === index ? { ...entry, opened } : entry)
                    }));
                  }} />
                  Marcar como abiertas o incompletas
                </label>
                <p className="muted-text">Esta marca es informativa. Para cambiar el saldo, editá las unidades de la tabla.</p>
              </details>
            )}
            <button type="button" className="secondary-button" onClick={() => update(current => ({ ...current, boxes: current.boxes.filter((_, position) => position !== index) }))}>
              Quitar del saldo online
            </button>
          </fieldset>
        );
      })}
      {canCountManually && !hasManualCount && (
        <button type="button" className="secondary-button" onClick={addManualCount}>Cargar unidades contadas</button>
      )}
    </section>
  );
}

function TestOrder({ order, boxes, disabled, resolve }) {
  const [source, setSource] = useState('office');
  const statusLabel = { reserved: 'Reservado', prepared: 'Preparado', cancelled: 'Cancelado' };
  return (
    <li>
      {order.sku} · {order.color} · {order.size} · {order.units} unidad(es) · {statusLabel[order.status]}
      {order.source && ` · ${order.source}`}
      {order.status === 'reserved' && (
        <div className="inline-actions">
          <label>
            Origen de prueba
            <select value={source} onChange={event => setSource(event.target.value)}>
              <option value="office">Sucursal de la oficina</option>
              <option value="branch">Otra sucursal</option>
              {boxes.map(box => <option key={box.label} value={`box:${box.label}`}>Caja {box.label}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => resolve('prepared', source)} disabled={disabled}>Confirmar preparación</button>
          <button type="button" className="secondary-button" onClick={() => resolve('cancelled')} disabled={disabled}>Cancelar reserva</button>
        </div>
      )}
    </li>
  );
}

function PilotOrders({ models, canWrite, busy, submit }) {
  const [modelId, setModelId] = useState('');
  const [itemId, setItemId] = useState('');
  const [units, setUnits] = useState('1');
  const model = models.find(row => row.id === modelId);
  const variant = model?.variants.find(row => row.itemId === itemId);

  return (
    <section>
      <h3>Pedidos online · Simulador</h3>
      <p className="muted-text">Probá reservas, preparación y cancelaciones. Elegir una caja descuenta del saldo del piloto. Una salida de sucursal se registra solo como origen de prueba.</p>
      {canWrite && models.length > 0 && (
        <form onSubmit={event => {
          event.preventDefault();
          submit(`/models/${model.id}/test-orders`, { itemId, units: Number(units), key: crypto.randomUUID() });
        }}>
          <fieldset disabled={busy}>
            <div className="inline-actions">
              <label>Modelo <select value={modelId} required onChange={event => { setModelId(event.target.value); setItemId(''); }}>
                <option value="">Seleccioná</option>
                {models.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
              </select></label>
              <label>Variante <select value={itemId} required onChange={event => setItemId(event.target.value)} disabled={!model}>
                <option value="">Seleccioná</option>
                {model?.variants.map(row => <option key={row.itemId} value={row.itemId} disabled={!row.available}>
                  {row.sku} · {row.color} · {row.size} · {row.available} disponibles
                </option>)}
              </select></label>
              <label>Unidades <input type="number" min="1" max={variant?.available || 1} step="1" required value={units} onChange={event => setUnits(event.target.value)} /></label>
              <button type="submit" disabled={!variant?.available}>Reservar pedido de prueba</button>
            </div>
          </fieldset>
        </form>
      )}
      {models.filter(model => model.testOrders?.length).map(model => (
        <section key={model.id}>
          <h4>{model.title}</h4>
          <ul>
            {[...model.testOrders].reverse().map(order => (
              <TestOrder
                key={order.key}
                order={order}
                boxes={model.boxes}
                disabled={busy || !canWrite}
                resolve={(status, source) => submit(`/models/${model.id}/test-orders/${order.key}/resolve`, { status, source })}
              />
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}

function DraftLocation({ model, locations, busy, onSend }) {
  const [selection, setSelection] = useState(null);
  const origins = new Set(model.boxes.map(box => box.sourceKey?.split(':')[1]));
  const inferred = origins.size === 1 ? locations.find(location => origins.has(location.id)) : null;
  const assigned = locations.find(location => location.shopifyId === model.draftShopifyLocationId);
  const locationId = model.draftShopifyLocationId ? assigned?.id || '' : selection ?? inferred?.id ?? '';

  return (
    <>
      <label>
        Ubicación de stock en Shopify
        <select value={locationId} onChange={event => setSelection(event.target.value)} disabled={busy || Boolean(model.draftShopifyLocationId)}>
          <option value="">{model.draftShopifyLocationId ? 'La ubicación asignada ya no está vinculada' : 'Elegí una ubicación'}</option>
          {locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
        </select>
      </label>
      {!locations.length && <span>Vinculá un depósito activo con Shopify en Ubicaciones.</span>}
      <button type="button" onClick={() => onSend(model, locationId)} disabled={busy || !locationId}>
        {model.productId || model.principal?.linked ? 'Sincronizar con Shopify' : 'Enviar borrador a Shopify'}
      </button>
    </>
  );
}

export default function ShopifyCatalogPage() {
  const api = useApi();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const itemId = params.get('articulo');
  const tab = params.get('vista') || 'catalogo';
  const canWrite = user?.permissions?.includes('items.write');
  const [models, setModels] = useState([]);
  const [locations, setLocations] = useState([]);
  const [editing, setEditing] = useState(null);
  const [expandedModelId, setExpandedModelId] = useState(null);
  const [readingPhoto, setReadingPhoto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let current = true;
    async function load() {
      setBusy(true);
      setError('');
      try {
        const [saved, destinations] = await Promise.all([
          api.get(`${endpoint}/models`),
          canWrite ? api.get(`${endpoint}/locations`) : []
        ]);
        if (!current) return;
        setModels(saved);
        setLocations(destinations);
        if (!itemId || !canWrite) return;
        const existing = saved.find(model => model.principal?.id === itemId || model.variants.some(row => row.itemId === itemId));
        if (existing) {
          setEditing(existing);
          return;
        }
        const [item] = await api.get(`${endpoint}/items?id=${encodeURIComponent(itemId)}`);
        if (!current) return;
        if (!item) {
          setError('El artículo no está disponible para el catálogo.');
          return;
        }
        const opening = await openPrincipal(api, emptyModel, item);
        if (current) setEditing(opening);
      } catch (err) {
        if (current) setError(err.message);
      } finally {
        if (current) setBusy(false);
      }
    }
    load();
    return () => { current = false; };
  }, [api, itemId, canWrite]);

  function replaceModel(model) {
    setModels(current => [...current.filter(row => row.id !== model.id), model]
      .sort((first, second) => first.title.localeCompare(second.title, 'es')));
  }

  async function save(event) {
    event.preventDefault();
    if (readingPhoto) return;
    const budgetErrors = catalogStockBudgetErrors(editing);
    if (budgetErrors.length) { setError(budgetErrors.join(' ')); setMessage(''); return; }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const colors = colorsFor(editing.variants);
      for (const variant of editing.variants) {
        if (variant.color.trim()) colors.set(colorKey(variant.color), variant.color.trim());
      }
      const galleries = [];
      for (const gallery of editing.galleries) {
        if (!colors.has(colorKey(gallery.color))) continue;
        const images = [];
        for (const image of gallery.images) {
          const stored = image.startsWith('data:image/')
            ? (await api.post(`${endpoint}/images`, { image })).path
            : image;
          images.push(stored);
        }
        galleries.push({ color: gallery.color, images });
      }
      const payload = {
        ...editing,
        principalItemId: editing.principal?.id,
        variants: editing.variants.map(({ itemId, sourceItemId, color, size }) => ({ itemId, sourceItemId, color, size })),
        galleries
      };
      const model = editing.id
        ? await api.put(`${endpoint}/models/${editing.id}`, payload)
        : await api.post(`${endpoint}/models`, payload);
      replaceModel(model);
      setEditing(null);
      setExpandedModelId(model.id);
      setMessage('Modelo guardado en GestionThibe.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function syncDraft(model, locationId) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const path = `${endpoint}/models/${model.id}/sync-draft`;
      const payload = { locationId, revision: model.revision };
      let saved;
      try {
        saved = await api.post(path, payload);
      } catch (err) {
        const missing = err.details?.details?.missingVariants;
        if (!missing?.length) throw err;
        const labels = missing.map(row => row.label).join('\n');
        if (!window.confirm(`¿Crear estas variantes en la ficha de Shopify?\n\n${labels}`)) return;
        saved = await api.post(path, { ...payload, confirmedVariantIds: missing.map(row => row.itemId) });
      }
      replaceModel(saved);
      setMessage('Ficha sincronizada en Shopify.');
    } catch (err) {
      setError(err.message);
      replaceModel({ ...model, pending: true, syncError: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function deleteDraft(model) {
    if (!window.confirm(`¿Eliminar el borrador de «${model.title}» del catálogo online de GestionThibe? Esta acción no se puede deshacer.`)) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api.delete(`${endpoint}/models/${model.id}?revision=${model.revision}`);
      setModels(current => current.filter(row => row.id !== model.id));
      setExpandedModelId(null);
      setMessage('Borrador eliminado del catálogo online.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitTestOrder(path, payload) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      replaceModel(await api.post(endpoint + path, payload));
      setMessage('Pedido de prueba actualizado.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const alerts = models.flatMap(model => model.variants
    .filter(variant => variant.available === 0)
    .map(variant => ({ model, variant })));

  return (
    <div className="page-wrapper shopify-page">
      <header className="page-header">
        <h2>Shopify · Catálogo online</h2>
        <p className="muted-text">Prepará un producto por vez. Revisá sus variantes, fotos y unidades antes de enviarlo como borrador a Shopify.</p>
        <nav className="inline-actions" aria-label="Shopify">
          <Link to="/shopify/catalogo">Catálogo online</Link>
          <Link to="/shopify/catalogo?vista=pedidos">Pedidos online</Link>
          <Link to="/shopify/catalogo?vista=alertas">Alertas de stock</Link>
          <Link to="/shopify/distribution">Distribución por caja</Link>
          <Link to="/shopify">Integración Shopify</Link>
        </nav>
      </header>
      {error && <ErrorMessage error={error} />}
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">Procesando…</p>}
      {tab === 'pedidos' ? (
        <PilotOrders models={models} canWrite={canWrite} busy={busy} submit={submitTestOrder} />
      ) : tab === 'alertas' ? (
        <section>
          <h3>Variantes del piloto sin stock</h3>
          <p className="muted-text">Acá aparecen los SKU del catálogo online cuyo saldo llegó a cero. Al reponer unidades o cancelar una reserva de prueba, el aviso se resuelve.</p>
          {alerts.length === 0 ? <p>No hay variantes sin stock.</p> : (
            <ul>
              {alerts.map(({ model, variant }) => (
                <li key={variant.itemId}>{model.title} · {variant.color} · {variant.size} · {variant.sku} · {modelStatus(model)}</li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <>
          {canWrite && !editing && <button type="button" onClick={() => setEditing({ ...emptyModel })} disabled={busy}>Nuevo modelo</button>}
          {editing && canWrite && (
            <form onSubmit={save}>
              <fieldset disabled={busy || readingPhoto}>
                <legend>{editing.id ? 'Editar modelo' : 'Nuevo modelo'}</legend>
                {(editing.principal || editing.id) && (
                  <div className="inline-actions">
                    <label>SKU principal <input required maxLength={60} readOnly={Boolean(editing.principal)} value={editing.code} onChange={event => setEditing({ ...editing, code: event.target.value })} /></label>
                    {principalArticleCode(editing) && (
                      <label>Código de artículo <input readOnly value={principalArticleCode(editing)} /></label>
                    )}
                    <label>Nombre en Shopify <input required maxLength={150} value={editing.title} onChange={event => setEditing({ ...editing, title: event.target.value })} /></label>
                  </div>
                )}
                {editing.principal?.linked && (
                  <p className="muted-text">Este SKU ya tiene una ficha en Shopify. Los cambios se sincronizan en esa misma ficha.</p>
                )}
                <VariantEditor model={editing} models={models} update={setEditing} disabled={busy} />
                {(editing.principal || editing.id) && <GalleryEditor model={editing} update={setEditing} onReading={setReadingPhoto} />}
                {(editing.principal || editing.id) && <BoxEditor model={editing} update={setEditing} />}
                {(editing.principal || editing.id) && <p className="muted-text">Guardá el producto para poder enviarlo como borrador a Shopify.</p>}
                <div className="inline-actions">
                  <button type="submit" disabled={!editing.variants.length}>Guardar modelo</button>
                  <button type="button" className="secondary-button" onClick={() => setEditing(null)}>Cerrar</button>
                </div>
              </fieldset>
            </form>
          )}
          {!editing && models.length > 0 && <h3>Envío a Shopify</h3>}
          {!editing && models.map(model => (
            <details key={model.id} open={expandedModelId === model.id}>
              <summary onClick={event => {
                event.preventDefault();
                setExpandedModelId(current => current === model.id ? null : model.id);
              }}>
                SKU principal {model.principal?.sku || model.code}{principalArticleCode(model) && ` · Código ${principalArticleCode(model)}`} · {model.title} · {model.variants.length} variante(s)
              </summary>
              <p>{modelStatus(model)}{model.syncError ? ` · ${model.syncError}` : ''}</p>
              <div className="table-wrapper">
                <table>
                  <thead><tr><th>SKU</th><th>Color</th><th>Talle</th><th>Disponibles para la web</th></tr></thead>
                  <tbody>
                    {model.variants.map(row => (
                      <tr key={row.itemId}><td>{row.shopifySku || row.sku || 'Artículo inexistente'}{row.sourceItemId && !row.shopifySku ? ' (generado)' : ''}</td><td>{row.color}</td><td>{row.size}</td><td>{row.available || 'Agotado'}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {canWrite && (
                <div className="inline-actions">
                  <button type="button" className="secondary-button" onClick={() => setEditing(model)} disabled={busy}>Editar</button>
                  <DraftLocation model={model} locations={locations} busy={busy} onSend={syncDraft} />
                  {model.pending && !model.productId && !model.syncedAt && !model.syncError && (
                    <button type="button" className="danger-button" onClick={() => deleteDraft(model)} disabled={busy}>Eliminar borrador</button>
                  )}
                </div>
              )}
            </details>
          ))}
        </>
      )}
    </div>
  );
}
