import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import useApi from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import ErrorMessage from '../../components/ErrorMessage.jsx';
import ArticleDistributionStock from './ArticleDistributionStock.jsx';
import { formatDateTime24 } from '../../utils/dateTime.js';
import { buildDistributionConfig, distributionFormError, distributionModes, matrixFromScale,
  matrixFromSuggestions, initialDistributionMatrix, hasDistributionSuggestions, mergeDistributionSuggestions,
  detectedDistributionOptions, initialDistributionForm, prefillDistributionUnitsPerBox, usableDistributionUnitsPerBox } from '../../utils/stockDistribution.js';
import './StockDistributionPage.css';

const endpoint = '/stock-distribution';
const emptyForm = () => initialDistributionForm(null);
const rowKey = row => JSON.stringify([row.color, row.size]);
const displayOption = value => value || 'Sin opción';
const sourceName = source => source ? `${source.scope === 'items' ? 'Artículo' : 'Grupo'}: ${source.name}` : 'Sin configuración';
const integer = value => String(value).trim() !== '' && Number.isSafeInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 1000000;

function VersionDetails({ version }) {
  const config = version.config;
  if (!config) return <span>Se restableció la herencia.</span>;
  return (
    <details>
      <summary>{distributionModes[config.mode]} · {config.unitsPerBox} unidades por caja</summary>
      <p>Margen: {config.safetyStock} por variante. Alerta: {config.lowStockThreshold} unidades.</p>
      {config.mode === 'scale' && <table><thead><tr><th>Color</th><th>Talle</th><th>Unidades por caja</th></tr></thead>
        <tbody>{config.scale.map((row, i) => <tr key={i}><td>{displayOption(row.color)}</td><td>{displayOption(row.size)}</td><td>{row.units}</td></tr>)}</tbody>
      </table>}
    </details>
  );
}

export default function StockDistributionPage() {
  const api = useApi();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const permissions = user?.permissions || [];
  const canRead = permissions.includes('items.read') && user?.role !== 'Operador';
  const canWrite = canRead && permissions.includes('items.write') && user?.canModifyQuantities !== false;
  const [scope, setScope] = useState(params.get('itemId') ? 'items' : 'groups');
  const [groupId, setGroupId] = useState(params.get('groupId') || '');
  const [itemId, setItemId] = useState(params.get('itemId') || '');
  const [groups, setGroups] = useState([]);
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [matrix, setMatrix] = useState(() => matrixFromScale());
  const [openingSuggestions, setOpeningSuggestions] = useState([]);
  const [openingError, setOpeningError] = useState('');
  const [matrixImportError, setMatrixImportError] = useState('');
  const [closedBoxes, setClosedBoxes] = useState('0');
  const [looseUnits, setLooseUnits] = useState({});
  const [manualRows, setManualRows] = useState([{ color: '', size: '', units: '0', counted: false }]);
  const [stockSource, setStockSource] = useState(null);
  const [articleStock, setArticleStock] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const recordRequest = useRef(0);
  const previewRequest = useRef(0);
  const recordRef = useRef(null);
  const articleStockRef = useRef(null);
  const unitsPerBoxEdited = useRef(false);
  const targetId = scope === 'groups' ? groupId : itemId;
  const target = `${scope}/${targetId}`;
  const activeTarget = useRef(target);
  activeTarget.current = target;

  function invalidatePreview() {
    previewRequest.current += 1;
    setPreview(null);
    setPreviewError('');
    setPreviewing(false);
  }

  function loadForm(config, suggestions = openingSuggestions) {
    setStockSource(null);
    setMatrixImportError('');
    unitsPerBoxEdited.current = false;
    const snapshot = scope === 'items' && articleStockRef.current?.itemId === itemId ? articleStockRef.current : null;
    setForm(initialDistributionForm(config, suggestions, snapshot?.unitsPerBox));
    setMatrix(initialDistributionMatrix(config, suggestions));
    setLooseUnits({});
    setManualRows([{ color: '', size: '', units: '0', counted: false }]);
    invalidatePreview();
  }

  function acceptRecord(response, suggestions = openingSuggestions) {
    recordRef.current = response;
    setRecord(response);
    setEditing(Boolean(response.ownConfig));
    loadForm(response.effective?.config, suggestions);
  }

  useEffect(() => {
    if (!canRead) return;
    let active = true;
    api.get('/groups').then(response => {
      if (active) setGroups((Array.isArray(response) ? response : []).map(group => ({
        ...group, id: group.id || group._id
      })).sort((a, b) => a.name.localeCompare(b.name, 'es')));
    }).catch(err => { if (active) setListError(err.message); });
    return () => { active = false; };
  }, [api, canRead]);

  useEffect(() => {
    if (!canRead || scope !== 'items') return;
    let active = true;
    setItemsLoading(true);
    setListError('');
    api.get('/items', { query: { search: appliedSearch, groupId, pageSize: 20, page } }).then(response => {
      if (!active) return;
      setItems(response.items || []);
      setTotal(response.total || 0);
    }).catch(err => {
      if (active) { setItems([]); setTotal(0); setListError(err.message); }
    }).finally(() => { if (active) setItemsLoading(false); });
    return () => { active = false; };
  }, [api, canRead, scope, appliedSearch, groupId, page]);

  useEffect(() => {
    const request = ++recordRequest.current;
    invalidatePreview();
    setClosedBoxes('0');
    setLooseUnits({});
    setManualRows([{ color: '', size: '', units: '0', counted: false }]);
    setStockSource(null);
    setOpeningSuggestions([]);
    setOpeningError('');
    setMatrixImportError('');
    recordRef.current = null;
    unitsPerBoxEdited.current = false;
    if (scope !== 'items' || articleStockRef.current?.itemId !== itemId) {
      articleStockRef.current = null;
      setArticleStock(null);
    }
    setRecord(null);
    setEditing(false);
    setError('');
    setSuccess('');
    if (!canRead || !targetId) { setLoading(false); return; }
    setLoading(true);
    const openingRequest = scope === 'items' ? api.get(`/shopify/catalog/items/${itemId}/opening`).then(suggestions => {
      if (!Array.isArray(suggestions)) throw new Error('La ficha no devolvió una lista de colores y talles válida.');
      matrixFromSuggestions(suggestions);
      return { suggestions, error: '' };
    }).catch(err => ({ suggestions: [], error: err.message })) : Promise.resolve({ suggestions: [], error: '' });
    Promise.all([api.get(`${endpoint}/${target}`), openingRequest]).then(([response, opening]) => {
      if (request !== recordRequest.current) return;
      setOpeningSuggestions(opening.suggestions);
      setOpeningError(opening.error);
      acceptRecord(response, opening.suggestions);
    }).catch(err => { if (request === recordRequest.current) setError(err.message); })
      .finally(() => { if (request === recordRequest.current) setLoading(false); });
    return () => { recordRequest.current += 1; previewRequest.current += 1; };
  }, [api, canRead, target]);

  function changeField(field, value) {
    if (field === 'unitsPerBox') unitsPerBoxEdited.current = true;
    setStockSource(null);
    setForm(current => ({ ...current, [field]: value }));
    setSuccess('');
    invalidatePreview();
  }

  function changeMatrix(next) {
    setStockSource(null);
    setMatrixImportError('');
    setMatrix(next);
    setSuccess('');
    invalidatePreview();
  }

  function bringArticleOptions() {
    try {
      changeMatrix(mergeDistributionSuggestions(matrix, openingSuggestions));
    } catch (err) {
      setMatrixImportError(err.message);
    }
  }

  function distributeByArticleOptions() {
    if (!canWrite || saving || scope !== 'items' || !record) return;
    try {
      const nextMatrix = mergeDistributionSuggestions(matrix, openingSuggestions);
      const base = editing ? form : initialDistributionForm(record.effective?.config, openingSuggestions, articleStock?.unitsPerBox);
      setForm({ ...base, mode: 'scale' });
      setEditing(true);
      changeMatrix(nextMatrix);
    } catch (err) {
      setMatrixImportError(err.message);
    }
  }

  function receiveArticleStock(snapshot) {
    if (activeTarget.current !== `items/${snapshot.itemId}`) return;
    articleStockRef.current = snapshot;
    setArticleStock(snapshot);
    if (recordRef.current?.targetId !== snapshot.itemId) return;
    setForm(current => {
      if (activeTarget.current !== `items/${snapshot.itemId}` || recordRef.current?.targetId !== snapshot.itemId) return current;
      return prefillDistributionUnitsPerBox(current, {
        hasEffectiveConfig: Boolean(recordRef.current.effective), edited: unitsPerBoxEdited.current,
        unitsPerBox: snapshot.unitsPerBox
      });
    });
  }

  function addAxis(axis) {
    if ((matrix[axis].length + 1) * matrix[axis === 'colors' ? 'sizes' : 'colors'].length > 50) return;
    changeMatrix(axis === 'colors' ? {
      ...matrix, colors: [...matrix.colors, `Color ${matrix.colors.length + 1}`],
      values: [...matrix.values, matrix.sizes.map(() => '0')]
    } : {
      ...matrix, sizes: [...matrix.sizes, `Talle ${matrix.sizes.length + 1}`],
      values: matrix.values.map(row => [...row, '0'])
    });
  }

  function removeAxis(axis, index) {
    if (matrix[axis].length <= 1) return;
    changeMatrix({ ...matrix, [axis]: matrix[axis].filter((_, i) => i !== index),
      values: axis === 'colors' ? matrix.values.filter((_, i) => i !== index)
        : matrix.values.map(row => row.filter((_, i) => i !== index)) });
  }

  function loadExample() {
    setForm(current => ({ ...current, mode: 'scale', unitsPerBox: '48' }));
    changeMatrix({ colors: ['Negro', 'Gris', 'Azul', 'Celeste'], sizes: ['30', '32', '34', '36', '38', '40'],
      values: Array.from({ length: 4 }, () => ['2', '2', '3', '2', '2', '1']) });
  }

  async function save(event) {
    event.preventDefault();
    if (!canWrite || !editing || !record || validationError) return;
    const requestTarget = target;
    setSaving(true); setError(''); setSuccess('');
    try {
      const response = await api.put(`${endpoint}/${requestTarget}`, {
        config: buildDistributionConfig(form, matrix), expectedRevision: record.revision
      });
      if (activeTarget.current !== requestTarget) return;
      acceptRecord(response);
      setSuccess('Parámetros guardados. Los saldos existentes conservan sus cantidades.');
    } catch (err) { if (activeTarget.current === requestTarget) setError(err.message); }
    finally { setSaving(false); }
  }

  async function reset() {
    if (!canWrite || !record?.ownConfig || !window.confirm('¿Volver a usar la configuración heredada? Se conservará la versión actual en el historial.')) return;
    const requestTarget = target;
    setSaving(true); setError(''); setSuccess('');
    try {
      const response = await api.post(`${endpoint}/${requestTarget}/reset`, { expectedRevision: record.revision });
      if (activeTarget.current !== requestTarget) return;
      acceptRecord(response);
      setSuccess('Se restableció la herencia.');
    } catch (err) { if (activeTarget.current === requestTarget) setError(err.message); }
    finally { setSaving(false); }
  }

  async function simulate() {
    if (validationError) { setPreviewError(validationError); return; }
    if (!integer(closedBoxes)) { setPreviewError('Ingresá entre 0 y 1.000.000 cajas cerradas, sin decimales.'); return; }
    const rows = form.mode === 'manual' ? manualRows : simulationRows.map(row => ({
      ...row, units: looseUnits[rowKey(row)] ?? '0', counted: true
    }));
    if (rows.some(row => row.counted && !integer(row.units))) {
      setPreviewError('Las unidades contadas deben ser enteros entre 0 y 1.000.000.'); return;
    }
    const request = ++previewRequest.current;
    setPreviewing(true); setPreview(null); setPreviewError('');
    try {
      const result = await api.post(`${endpoint}/preview`, {
        config: buildDistributionConfig(form, matrix), closedBoxes: Number(closedBoxes),
        looseUnits: rows.map(row => ({ color: row.color.trim(), size: row.size.trim(),
          units: row.counted ? Number(row.units) : 0, counted: row.counted }))
      });
      if (request === previewRequest.current) setPreview(result);
    } catch (err) { if (request === previewRequest.current) setPreviewError(err.message); }
    finally { if (request === previewRequest.current) setPreviewing(false); }
  }

  const validationError = distributionFormError(form, matrix);
  const scaleTotal = matrix.values.flat().reduce((sum, value) => sum + (Number(value) || 0), 0);
  const simulationRows = form.mode === 'scale' ? matrix.colors.flatMap(color => matrix.sizes.map(size => ({ color, size })))
    : [{ color: '', size: '' }];
  const readOnly = !canWrite || !editing || saving;
  const hasConfig = Boolean(record?.effective || editing);
  const detectedOptions = detectedDistributionOptions(openingSuggestions);
  const currentArticleStock = scope === 'items' && articleStock?.itemId === itemId ? articleStock : null;
  const articleBoxCapacity = currentArticleStock?.unitsPerBox;
  const hasArticleBoxCapacity = usableDistributionUnitsPerBox(articleBoxCapacity);
  const capacityDiffers = hasArticleBoxCapacity && String(form.unitsPerBox).trim() !== '' && Number(form.unitsPerBox) !== articleBoxCapacity;
  const currentStockConfig = scope === 'items' && record?.targetId === itemId && hasConfig && !loading && !validationError
    ? buildDistributionConfig(form, matrix) : null;

  function useCurrentStock(imported) {
    if (saving || !currentStockConfig || scope !== 'items' || imported.source.itemId !== itemId) return;
    invalidatePreview();
    setClosedBoxes(imported.closedBoxes);
    setLooseUnits(imported.looseUnits);
    setManualRows(imported.manualRows);
    setStockSource(imported.source);
  }

  if (!canRead) return <ErrorMessage error="No tiene permisos para consultar la distribución de stock." />;

  return (
    <div className="stock-distribution">
      <div className="sd-heading"><div><p className="sd-eyebrow">Catálogo online</p><h2>Distribución por caja</h2>
        <p>Definí una base por grupo y personalizala para los artículos que necesiten otra escala.</p></div>
        <Link to="/shopify/catalogo" className="sd-link">Ir al catálogo online</Link>
      </div>
      <p className="sd-notice">Guardar parámetros no modifica los saldos ni envía stock a Shopify. El margen de seguridad y la alerta se muestran en la simulación.</p>

      <section className="section-card sd-target">
        <h3>1. Elegí dónde configurar</h3>
        <div className="sd-fields">
          <label>Nivel<select value={scope} disabled={saving} onChange={event => setScope(event.target.value)}>
            <option value="groups">Grupo</option><option value="items">Artículo</option></select></label>
          <label>{scope === 'groups' ? 'Grupo' : 'Filtrar artículos por grupo'}<select value={groupId} disabled={saving} onChange={event => {
            setGroupId(event.target.value); setPage(1); if (scope === 'items') setItemId('');
          }}><option value="">{scope === 'groups' ? 'Elegí un grupo' : 'Todos los grupos'}</option>
            {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select></label>
        </div>
        {scope === 'items' && <>
          <form className="sd-search" onSubmit={event => { event.preventDefault(); setAppliedSearch(search.trim()); setPage(1); }}>
            <label>Buscar por código, SKU o descripción<input value={search} onChange={event => setSearch(event.target.value)} disabled={saving} /></label>
            <button type="submit" className="secondary-button" disabled={itemsLoading || saving}>Buscar</button>
          </form>
          {itemsLoading ? <p role="status">Buscando artículos…</p> : <>
            <div className="sd-item-list">{items.map(item => <button key={item.id || item._id} type="button"
              className={`sd-item ${itemId === (item.id || item._id) ? 'sd-selected' : ''}`} disabled={saving}
              onClick={() => setItemId(item.id || item._id)} aria-pressed={itemId === (item.id || item._id)}>
              <strong>{item.code}</strong><span>{item.description}</span></button>)}</div>
            {!items.length && <p>No se encontraron artículos con estos filtros.</p>}
            <div className="sd-pagination"><button type="button" className="secondary-button" onClick={() => setPage(value => value - 1)} disabled={page <= 1 || saving}>Anterior</button>
              <span>Página {page} · {total} artículos</span><button type="button" className="secondary-button" onClick={() => setPage(value => value + 1)} disabled={page * 20 >= total || saving}>Siguiente</button></div>
          </>}
        </>}
        <ErrorMessage error={listError} />
      </section>

      {scope === 'items' && itemId && <ArticleDistributionStock key={itemId} itemId={itemId}
        config={currentStockConfig} disabled={saving} onUseStock={useCurrentStock} onStockLoaded={receiveArticleStock} />}

      <ErrorMessage error={error} />
      {success && <div className="success-message" role="status">{success}</div>}
      {loading && <p role="status">Cargando parámetros…</p>}
      {!targetId && <p className="sd-empty">Elegí {scope === 'groups' ? 'un grupo' : 'un artículo'} para consultar o definir su distribución.</p>}
      {record && !loading && <>
        <section className="section-card">
          <div className="sd-section-title"><div><h3>2. Parámetros de {record.targetName}</h3>
            <p className="sd-muted">{record.ownConfig ? 'Configuración propia' : record.effective ? 'Configuración heredada' : 'Todavía no hay una regla definida'}
              {record.effective && ` · ${sourceName(record.effective.source)} · versión ${record.effective.revision}`}</p></div>
            <div className="sd-actions">
              {canWrite && !editing && <button type="button" onClick={() => { loadForm(record.effective?.config); setEditing(true); setSuccess(''); }}>
                {record.effective ? 'Personalizar' : 'Crear configuración'}</button>}
              {canWrite && record.ownConfig && <button type="button" className="secondary-button" onClick={reset} disabled={saving}>Volver a heredar</button>}
              {canWrite && editing && !record.ownConfig && <button type="button" className="secondary-button" onClick={() => acceptRecord(record)} disabled={saving}>Cancelar personalización</button>}
            </div>
          </div>
          {scope === 'items' && <div className="sd-article-options">
            <strong>Opciones detectadas en la ficha del artículo</strong>
            {openingError ? <p className="sd-validation">No se pudieron traer los colores y talles de la ficha: {openingError} La regla guardada se conserva.</p>
              : <>
                {detectedOptions.colors.length > 0 && <p><strong>Colores:</strong> {detectedOptions.colors.join(', ')}</p>}
                {detectedOptions.sizes.length > 0 && <p><strong>Talles:</strong> {detectedOptions.sizes.join(', ')}</p>}
                {!detectedOptions.colors.length && !detectedOptions.sizes.length && <p>La ficha del artículo no tiene colores ni talles cargados. Completalos en Artículos o ingresalos en la matriz.</p>}
                {form.mode === 'simple' && detectedOptions.combinationCount > 1 && <div className="sd-options-warning">
                  <p>La ficha tiene {detectedOptions.combinationCount} combinaciones, pero esta regla está en modo Simple. Para definir cuántas unidades trae cada color o talle, prepará una escala.</p>
                  {canWrite && <button type="button" className="secondary-button" disabled={saving} onClick={distributeByArticleOptions}>Distribuir por colores y talles</button>}
                  <p className="sd-muted">El cambio prepara un borrador con cantidades en cero para las combinaciones nuevas. Se guarda únicamente al pulsar Guardar parámetros.</p>
                </div>}
              </>}
            <ErrorMessage error={form.mode !== 'scale' ? matrixImportError : ''} />
          </div>}
          {currentArticleStock && <div className="sd-article-capacity">
            <span>Ficha del artículo: <strong>{articleBoxCapacity ?? 'Sin dato'}</strong>{articleBoxCapacity != null ? ' unidades por caja' : ''}.</span>
            {capacityDiffers && <p className="sd-capacity-warning">La ficha indica {articleBoxCapacity} unidades por caja y la configuración actual indica {form.unitsPerBox}. Revisá cuál corresponde a las cajas que vas a distribuir.</p>}
            {canWrite && hasArticleBoxCapacity && Number(form.unitsPerBox) !== articleBoxCapacity && <button type="button" className="secondary-button" disabled={saving} onClick={() => {
              setEditing(true);
              changeField('unitsPerBox', String(articleBoxCapacity));
            }}>Usar {articleBoxCapacity} de la ficha</button>}
          </div>}
          {hasConfig && <form onSubmit={save}>
            <fieldset disabled={readOnly} className="sd-editor">
              <div className="sd-fields">
                <label>Modo de stock<select value={form.mode} onChange={event => changeField('mode', event.target.value)}>
                  {Object.entries(distributionModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select></label>
                <label>Unidades por caja<input type="number" min="1" max="1000000" step="1" required value={form.unitsPerBox} onChange={event => changeField('unitsPerBox', event.target.value)} /></label>
                <label>Margen por variante<input type="number" min="0" max="1000000" step="1" required value={form.safetyStock} onChange={event => changeField('safetyStock', event.target.value)} /></label>
                <label>Alerta con stock publicable ≤<input type="number" min="0" max="1000000" step="1" required value={form.lowStockThreshold} onChange={event => changeField('lowStockThreshold', event.target.value)} /></label>
              </div>
              <p className="sd-mode-help">{form.mode === 'simple' ? 'Todas las unidades son iguales. Cajas cerradas × unidades por caja + unidades sueltas.' : form.mode === 'scale'
                ? 'Cada celda indica cuántas unidades de ese color y talle trae una caja cerrada.'
                : 'El surtido se cuenta por variante. Las cajas sin contar no generan disponibilidad.'}</p>
              {form.mode === 'scale' && <>
                <div className="sd-actions"><button type="button" className="secondary-button" onClick={() => addAxis('colors')} disabled={(matrix.colors.length + 1) * matrix.sizes.length > 50}>Agregar color</button>
                  <button type="button" className="secondary-button" onClick={() => addAxis('sizes')} disabled={(matrix.sizes.length + 1) * matrix.colors.length > 50}>Agregar talle</button>
                  {scope === 'items' && hasDistributionSuggestions(openingSuggestions) && <button type="button" className="secondary-button" onClick={bringArticleOptions}>Traer colores y talles</button>}
                  <button type="button" className="secondary-button" onClick={loadExample}>Cargar ejemplo FY01</button></div>
                {scope === 'items' && hasDistributionSuggestions(openingSuggestions) && <p className="sd-muted">Los colores y talles provienen de la ficha del artículo, igual que en el catálogo. Traerlos conserva las cantidades y combinaciones anteriores; las nuevas celdas se agregan en cero. Las unidades por variante se ingresan a mano.</p>}
                <ErrorMessage error={matrixImportError} />
                <p className="sd-muted">Si el artículo solo tiene color o solo talle, dejá vacía la otra dimensión. Máximo 50 combinaciones.</p>
                <div className="sd-table-scroll"><table className="sd-matrix"><thead><tr><th scope="col">Color / Talle</th>
                  {matrix.sizes.map((size, j) => <th scope="col" key={j}><div className="sd-axis"><input aria-label={`Nombre del talle ${j + 1}`} value={size} placeholder="Sin talle"
                    onChange={event => changeMatrix({ ...matrix, sizes: matrix.sizes.map((value, index) => index === j ? event.target.value : value) })} maxLength={100} />
                    <button type="button" className="sd-remove" aria-label={`Quitar talle ${size || j + 1}`} disabled={matrix.sizes.length <= 1} onClick={() => removeAxis('sizes', j)}>×</button></div></th>)}<th scope="col">Total</th></tr></thead>
                  <tbody>{matrix.colors.map((color, i) => <tr key={i}><th scope="row"><div className="sd-axis"><input aria-label={`Nombre del color ${i + 1}`} value={color} placeholder="Sin color" maxLength={100}
                    onChange={event => changeMatrix({ ...matrix, colors: matrix.colors.map((value, index) => index === i ? event.target.value : value) })} />
                    <button type="button" className="sd-remove" aria-label={`Quitar color ${color || i + 1}`} disabled={matrix.colors.length <= 1} onClick={() => removeAxis('colors', i)}>×</button></div></th>
                    {matrix.sizes.map((size, j) => <td key={j}><input type="number" min="0" max="1000000" step="1" required aria-label={`Unidades de ${color || 'sin color'}, talle ${size || 'sin talle'}`} value={matrix.values[i][j]}
                      onChange={event => changeMatrix({ ...matrix, values: matrix.values.map((row, r) => r === i ? row.map((value, c) => c === j ? event.target.value : value) : row) })} /></td>)}
                    <td>{matrix.values[i].reduce((sum, value) => sum + (Number(value) || 0), 0)}</td></tr>)}</tbody>
                  <tfoot><tr><th colSpan={matrix.sizes.length + 1}>Total por caja</th><td>{scaleTotal} / {form.unitsPerBox || '—'}</td></tr></tfoot>
                </table></div>
              </>}
            </fieldset>
            {editing && validationError && <p className="sd-validation" role="status">{validationError}</p>}
            {canWrite && editing && <div className="sd-save"><button type="submit" disabled={saving || Boolean(validationError)}>{saving ? 'Guardando…' : 'Guardar parámetros'}</button>
              <span className="sd-muted">Cada guardado conserva una versión anterior.</span></div>}
          </form>}
          {record.inherited && record.ownConfig && <p className="sd-muted">Al volver a heredar se usará {sourceName(record.inherited.source)}.</p>}
        </section>

        {hasConfig && <section className="section-card">
          <h3>3. Simulá el resultado</h3><p className="sd-muted">Usá cantidades de prueba del depósito. El margen se descuenta una vez por variante y el resultado mínimo es cero.</p>
          <label className="sd-box-count">Cajas cerradas<input type="number" min="0" max="1000000" step="1" value={closedBoxes} onChange={event => { setClosedBoxes(event.target.value); invalidatePreview(); }} /></label>
          <div className="sd-table-scroll"><table><thead><tr><th>Color</th><th>Talle</th><th>{form.mode === 'manual' ? 'Unidades contadas' : 'Unidades sueltas contadas'}</th>{form.mode === 'manual' && <><th>Contada</th><th>Acción</th></>}</tr></thead>
            <tbody>{(form.mode === 'manual' ? manualRows : simulationRows).map((row, index) => <tr key={index}>
              <td>{form.mode === 'manual' ? <input aria-label={`Color de la variante manual ${index + 1}`} value={row.color} maxLength={100} onChange={event => {
                setManualRows(current => current.map((entry, i) => i === index ? { ...entry, color: event.target.value } : entry)); invalidatePreview();
              }} /> : displayOption(row.color)}</td>
              <td>{form.mode === 'manual' ? <input aria-label={`Talle de la variante manual ${index + 1}`} value={row.size} maxLength={100} onChange={event => {
                setManualRows(current => current.map((entry, i) => i === index ? { ...entry, size: event.target.value } : entry)); invalidatePreview();
              }} /> : displayOption(row.size)}</td>
              <td><input type="number" min="0" max="1000000" step="1" aria-label={`Unidades contadas de la variante ${index + 1}`} disabled={form.mode === 'manual' && !row.counted}
                value={form.mode === 'manual' ? row.units : looseUnits[rowKey(row)] ?? '0'} onChange={event => {
                  if (form.mode === 'manual') setManualRows(current => current.map((entry, i) => i === index ? { ...entry, units: event.target.value } : entry));
                  else setLooseUnits(current => ({ ...current, [rowKey(row)]: event.target.value }));
                  invalidatePreview();
                }} /></td>
              {form.mode === 'manual' && <><td><input type="checkbox" aria-label={`Variante ${index + 1} contada`} checked={row.counted} onChange={event => {
                setManualRows(current => current.map((entry, i) => i === index ? { ...entry, counted: event.target.checked } : entry)); invalidatePreview();
              }} /></td><td><button type="button" className="secondary-button" disabled={manualRows.length <= 1} onClick={() => { setManualRows(current => current.filter((_, i) => i !== index)); invalidatePreview(); }}>Quitar</button></td></>}
            </tr>)}</tbody></table></div>
          {form.mode === 'manual' && <div className="sd-actions"><button type="button" className="secondary-button" disabled={manualRows.length >= 50} onClick={() => {
            setManualRows(current => [...current, { color: '', size: '', units: '0', counted: false }]); invalidatePreview();
          }}>Agregar variante</button><span className="sd-muted">Una variante sin contar se muestra con disponibilidad cero.</span></div>}
          {stockSource && <div className="sd-stock-source" role="status">
            <strong>Base tomada de {stockSource.locationName}</strong><span>Consulta: {formatDateTime24(stockSource.readAt)}. Se reemplazaron las cantidades de prueba; podés ajustarlas para simular.</span>
            <span>Verificá que las {stockSource.boxes} cajas registradas sigan cerradas y correspondan a esta escala y lote.</span>
            {stockSource.unassignedUnits > 0 && <span className="sd-stock-pending">Sueltas pendientes de conteo por variante al cargar: {stockSource.unassignedUnits}. Ingresalas en las filas correspondientes; no se asignaron automáticamente.</span>}
            {stockSource.manual && <span>Modo Manual: las cajas copiadas solo avisan que hay cajas sin contar. Ninguna variante se marcó como contada.</span>}
          </div>}
          <div className="sd-actions"><button type="button" onClick={simulate} disabled={Boolean(validationError) || previewing}>{previewing ? 'Calculando…' : 'Simular distribución'}</button></div>
          <ErrorMessage error={previewError} />
          {preview && <div className="sd-results" aria-live="polite"><div className="sd-result-total"><span>Total calculado <strong>{preview.totalUnits}</strong></span><span>Publicable con margen <strong>{preview.totalAvailable}</strong></span></div>
            {preview.uncountedBoxes > 0 && <p className="sd-validation">Hay {preview.uncountedBoxes} cajas sin contar. No aportan disponibilidad en modo Manual.</p>}
            <div className="sd-table-scroll"><table><thead><tr><th>Color</th><th>Talle</th><th>En cajas</th><th>Sueltas / contadas</th><th>Total</th><th>Publicable</th><th>Estado</th></tr></thead>
              <tbody>{preview.variants.map((row, i) => <tr key={i}><td>{displayOption(row.color)}</td><td>{displayOption(row.size)}</td><td>{row.closedUnits}</td><td>{row.looseUnits}</td><td>{row.totalUnits}</td><td><strong>{row.available}</strong></td>
                <td>{row.counted === false ? 'Sin contar' : row.lowStock ? <span className="sd-alert">Stock bajo</span> : 'Disponible'}</td></tr>)}</tbody></table></div>
          </div>}
        </section>}

        <section className="section-card"><h3>Historial de parámetros</h3><p className="sd-muted">Las nuevas reglas no recalculan saldos ni lotes anteriores. Conservá la versión correspondiente a cada lote.</p>
          {record.history?.length ? <div className="sd-table-scroll"><table><thead><tr><th>Versión</th><th>Fecha</th><th>Usuario</th><th>Configuración</th></tr></thead>
            <tbody>{[...record.history].reverse().map(version => <tr key={version.revision}><td>{version.revision}</td><td>{formatDateTime24(version.at)}</td><td>{version.by || '—'}</td><td><VersionDetails version={version} /></td></tr>)}</tbody></table></div>
            : <p>Aún no se guardaron versiones propias para {record.targetName}.</p>}
        </section>
      </>}
    </div>
  );
}
