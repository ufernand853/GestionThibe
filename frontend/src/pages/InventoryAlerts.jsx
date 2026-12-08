import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import useApi from '../hooks/useApi.js';
import { useAuth } from '../context/AuthContext.jsx';
import LoadingIndicator from '../components/LoadingIndicator.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import { formatQuantity } from '../utils/quantity.js';
import { computeTotalStockFromMap } from '../utils/stockStatus.js';
import { computeInventoryAlerts, RECOUNT_THRESHOLD_DAYS } from '../utils/inventoryAlerts.js';
import {
  buildSeasonalWithdrawalItemSummaries,
  computeSeasonalWithdrawalAlerts,
  filterWithdrawalAlerts,
  WITHDRAWAL_ALERT_DAYS
} from '../utils/seasonalWithdrawalAlerts.js';

const ALERTS_PAGE_SIZE = 20;

const PaginationControls = ({ page, totalItems, onPageChange, label }) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / ALERTS_PAGE_SIZE));
  if (totalPages <= 1) {
    return null;
  }

  return (
    <div className="pagination-controls" aria-label={`Paginación de ${label}`}>
      <button
        type="button"
        className="secondary-button"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
      >
        Anterior
      </button>
      <span>
        Página {page} de {totalPages} · {totalItems} artículos
      </span>
      <button
        type="button"
        className="secondary-button"
        disabled={page >= totalPages}
        onClick={() => onPageChange(page + 1)}
      >
        Siguiente
      </button>
    </div>
  );
};

const formatUpdatedAt = value => {
  if (!value) {
    return 'Sin registro';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'Sin registro';
  }
  return date.toLocaleString('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short'
  });
};

const formatRecountReasons = item => {
  const reasons = item?.reasons || [];
  const parts = [];
  if (reasons.includes('manual')) {
    parts.push('Marcado manualmente');
  }
  if (reasons.includes('stale')) {
    if (item?.staleDays === null) {
      parts.push('Sin registro de actualización');
    } else if (item.staleDays === 1) {
      parts.push('1 día sin actualización');
    } else {
      parts.push(`${item.staleDays} días sin actualización`);
    }
  }
  if (parts.length === 0) {
    return 'Recuento pendiente';
  }
  return parts.join(' · ');
};

const buildItemSummaries = items =>
  (Array.isArray(items) ? items : []).map(item => ({
    id: item.id,
    code: item.code,
    description: item.description,
    group: item.group || null,
    groupId:
      item.groupId ||
      item.group?.id ||
      item.group?._id ||
      (typeof item.group === 'object' ? item.group?.id || item.group?._id : null) ||
      null,
    needsRecount: Boolean(item.needsRecount),
    updatedAt: item.updatedAt || null,
    stock: item.stock || {},
    lastCountedAt: item.lastCountedAt || null,
    lastCountedBy: item.lastCountedBy || null,
    total: computeTotalStockFromMap(item.stock),
    season: item.attributes?.season || '',
    createdAt: item.createdAt
  }));

export default function InventoryAlertsPage() {
  const api = useApi();
  const { user } = useAuth();
  const location = useLocation();
  const permissions = useMemo(() => user?.permissions || [], [user]);
  const canViewCatalog = permissions.includes('items.read');
  const canWrite = permissions.includes('items.write');
  const canManageRequests = permissions.includes('stock.request') || permissions.includes('stock.approve');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [itemsSnapshot, setItemsSnapshot] = useState([]);
  const [activeSection, setActiveSection] = useState('all');
  const [recountSearch, setRecountSearch] = useState('');
  const [outOfStockSearch, setOutOfStockSearch] = useState('');
  const [withdrawalSearch, setWithdrawalSearch] = useState(
    () => new URLSearchParams(location.search).get('withdrawalSearch') || ''
  );
  const [outOfStockPage, setOutOfStockPage] = useState(1);
  const [withdrawalPage, setWithdrawalPage] = useState(1);
  const [locations, setLocations] = useState([]);
  const [requests, setRequests] = useState([]);
  const [editingRecount, setEditingRecount] = useState(null);
  const [recountStock, setRecountStock] = useState({});
  const [savingRecount, setSavingRecount] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const recountThresholdDays = RECOUNT_THRESHOLD_DAYS;

  useEffect(() => {
    setWithdrawalSearch(new URLSearchParams(location.search).get('withdrawalSearch') || '');
    setWithdrawalPage(1);
  }, [location.search]);

  useEffect(() => {
    let active = true;
    if (!canViewCatalog) {
      setItemsSnapshot([]);
      setLoading(false);
      return () => {
        active = false;
      };
    }
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const loadAllItems = async (query = {}) => {
          const collectedItems = [];
          const seenIds = new Set();
          let pageNumber = 1;
          const pageSize = 200;
          let totalItems = null;
          while (true) {
            const response = await api.get('/items', {
              query: { ...query, includeBoxStockSince: canManageRequests, page: pageNumber, pageSize }
            });
            if (!active) return [];
            const pageItems = Array.isArray(response?.items) ? response.items : [];
            pageItems.forEach(item => {
              const id = item?.id;
              if (id && !seenIds.has(id)) {
                seenIds.add(id);
                collectedItems.push(item);
              }
            });
            const responseTotal = Number(response?.total);
            if (Number.isFinite(responseTotal) && responseTotal >= 0) {
              totalItems = responseTotal;
            }
            const effectivePageSize = Number(response?.pageSize) || pageSize;
            if (pageItems.length < effectivePageSize || (totalItems !== null && collectedItems.length >= totalItems)) {
              break;
            }
            pageNumber += 1;
          }
          return collectedItems;
        };
        const collectedItems = await loadAllItems();
        if (!active) return;
        setItemsSnapshot(collectedItems);
        if (canManageRequests) {
          const requestsResponse = await api.get('/stock/requests');
          setRequests(Array.isArray(requestsResponse) ? requestsResponse : []);
        }
        const locationsResponse = await api.get('/locations');
        setLocations(Array.isArray(locationsResponse) ? locationsResponse : locationsResponse?.items || []);
      } catch (err) {
        if (!active) {
          return;
        }
        setError(err);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [api, canManageRequests, canViewCatalog, canWrite]);

  const locationId = location => String(location?.id || location?._id || '');
  const beginRecountEdit = item => {
    const draft = {};
    locations.forEach(location => {
      const id = locationId(location);
      const quantity = item.stock?.[id] || { boxes: 0, units: 0 };
      draft[id] = { boxes: String(quantity.boxes || ''), units: String(quantity.units || '') };
    });
    setRecountStock(draft);
    setEditingRecount(item);
  };
  const updateRecountStock = (id, field, value) => {
    if (value !== '' && (!Number.isFinite(Number(value)) || Number(value) < 0)) return;
    setRecountStock(prev => ({ ...prev, [id]: { ...prev[id], [field]: value } }));
  };
  const confirmRecount = async (item, stock = null) => {
    setSavingRecount(true);
    setError(null);
    try {
      const payload = stock ? {
        stock: Object.fromEntries(Object.entries(stock).map(([id, quantity]) => [id, {
          boxes: Number(quantity.boxes || 0), units: Number(quantity.units || 0)
        }]))
      } : {};
      const updatedItem = await api.patch(`/items/${item.id}/recount`, payload);
      setItemsSnapshot(prev => prev.map(candidate => candidate.id === item.id
        ? { ...candidate, ...updatedItem }
        : candidate));
      setEditingRecount(null);
      setSuccessMessage(`Recuento de ${item.code} confirmado.`);
    } catch (err) {
      setError(err);
    } finally {
      setSavingRecount(false);
    }
  };

  useEffect(() => {
    if (loading) {
      return;
    }
    const hash = location.hash?.replace('#', '');
    if (hash === 'recount' || hash === 'out-of-stock' || (hash === 'withdrawal' && canManageRequests)) {
      setActiveSection(hash);
    } else {
      setActiveSection('all');
    }
  }, [canManageRequests, location.hash, loading]);

  useEffect(() => {
    if (loading) {
      return;
    }
    const hash = location.hash?.replace('#', '');
    if (!hash) {
      return;
    }
    const target = document.getElementById(hash);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
      }
    }
  }, [activeSection, location.hash, loading]);

  const itemSummaries = useMemo(() => buildItemSummaries(itemsSnapshot), [itemsSnapshot]);
  const boxedItemSummaries = useMemo(
    () => buildSeasonalWithdrawalItemSummaries(itemsSnapshot, locations),
    [itemsSnapshot, locations]
  );
  const { recount: recountItems, outOfStock: outOfStockItems } = useMemo(
    () => computeInventoryAlerts(itemSummaries, { thresholdDays: recountThresholdDays }),
    [itemSummaries, recountThresholdDays]
  );
  const seasonalWithdrawalAlerts = useMemo(
    () => computeSeasonalWithdrawalAlerts(boxedItemSummaries, requests),
    [boxedItemSummaries, requests]
  );
  const withdrawalReviewItems = useMemo(
    () => [...seasonalWithdrawalAlerts.alerts, ...seasonalWithdrawalAlerts.pendingStockDates],
    [seasonalWithdrawalAlerts.alerts, seasonalWithdrawalAlerts.pendingStockDates]
  );

  const filteredRecountItems = useMemo(() => {
    const query = recountSearch.trim().toLowerCase();
    if (!query) {
      return recountItems;
    }
    return recountItems.filter(item => {
      const candidates = [item.code, item.description, item.group?.name];
      return candidates.some(value => typeof value === 'string' && value.toLowerCase().includes(query));
    });
  }, [recountItems, recountSearch]);

  const filteredOutOfStockItems = useMemo(() => {
    const query = outOfStockSearch.trim().toLowerCase();
    if (!query) {
      return outOfStockItems;
    }
    return outOfStockItems.filter(item => {
      const candidates = [item.code, item.description, item.group?.name];
      return candidates.some(value => typeof value === 'string' && value.toLowerCase().includes(query));
    });
  }, [outOfStockItems, outOfStockSearch]);

  const outOfStockTotalPages = Math.max(1, Math.ceil(filteredOutOfStockItems.length / ALERTS_PAGE_SIZE));
  const filteredWithdrawalItems = useMemo(
    () => filterWithdrawalAlerts(withdrawalReviewItems, withdrawalSearch),
    [withdrawalReviewItems, withdrawalSearch]
  );
  const withdrawalTotalPages = Math.max(
    1,
    Math.ceil(filteredWithdrawalItems.length / ALERTS_PAGE_SIZE)
  );
  const paginatedOutOfStockItems = filteredOutOfStockItems.slice(
    (outOfStockPage - 1) * ALERTS_PAGE_SIZE,
    outOfStockPage * ALERTS_PAGE_SIZE
  );
  const paginatedWithdrawalItems = filteredWithdrawalItems.slice(
    (withdrawalPage - 1) * ALERTS_PAGE_SIZE,
    withdrawalPage * ALERTS_PAGE_SIZE
  );

  useEffect(() => {
    setOutOfStockPage(current => Math.min(current, outOfStockTotalPages));
  }, [outOfStockTotalPages]);

  useEffect(() => {
    setWithdrawalPage(current => Math.min(current, withdrawalTotalPages));
  }, [withdrawalTotalPages]);

  const recountHelperText =
    recountThresholdDays > 0
      ? `Incluye artículos marcados manualmente o sin actualización en ${recountThresholdDays}+ días.`
      : 'Incluye artículos marcados manualmente o sin registro de actualización automática.';

  if (!canViewCatalog) {
    return (
      <div className="inventory-alerts-page">
        <h2>Alertas de inventario</h2>
        <p style={{ color: '#475569', marginTop: '-0.4rem' }}>
          Consulte los artículos que requieren seguimiento especial del stock.
        </p>
        <ErrorMessage error="No posee permisos para visualizar el catálogo de artículos." />
      </div>
    );
  }

  return (
    <div className="inventory-alerts-page">
      <h2>Alertas de inventario</h2>
      <p style={{ color: '#475569', marginTop: '-0.4rem' }}>
        Revise los artículos sin stock disponible y aquellos que necesitan un nuevo recuento.
      </p>

      {error && <ErrorMessage error={error} />}
      {successMessage && <div className="success-message">{successMessage}</div>}

      {editingRecount && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <h3>Editar cantidad · {editingRecount.code}</h3>
            <p>{editingRecount.description}</p>
            <div className="recount-location-list">
              {locations.map(location => {
                const id = locationId(location);
                return <div className="recount-location-row" key={id}>
                  <strong>{location.name}</strong>
                  <label>Cajas<input type="number" min="0" value={recountStock[id]?.boxes ?? ''} onChange={event => updateRecountStock(id, 'boxes', event.target.value)} /></label>
                  <label>Unidades<input type="number" min="0" value={recountStock[id]?.units ?? ''} onChange={event => updateRecountStock(id, 'units', event.target.value)} /></label>
                </div>;
              })}
            </div>
            <div className="inline-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="secondary-button" onClick={() => setEditingRecount(null)}>Cancelar</button>
              <button type="button" onClick={() => confirmRecount(editingRecount, recountStock)} disabled={savingRecount}>{savingRecount ? 'Guardando…' : 'Guardar y marcar OK'}</button>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <LoadingIndicator message="Cargando alertas de inventario..." />
      ) : (
        <>
          {(activeSection === 'all' || activeSection === 'recount') && (
            <section className="section-card" id="recount" tabIndex={-1}>
              <div className="flex-between" style={{ alignItems: 'flex-start', gap: '1rem' }}>
                <div>
                  <h3>Artículos con recuento pendiente</h3>
                  <p style={{ color: '#475569', marginTop: '-0.5rem' }}>
                    {recountHelperText}
                  </p>
                </div>
                <span className="badge">Total: {recountItems.length}</span>
              </div>
              {recountItems.length === 0 ? (
                <p style={{ color: '#64748b', fontSize: '0.9rem', marginTop: '1rem' }}>
                  No hay artículos pendientes de recuento.
                </p>
              ) : (
                <>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.75rem',
                      marginTop: '1rem'
                    }}
                  >
                    <div style={{ color: '#64748b', fontSize: '0.85rem' }}>
                      Coincidencias: {filteredRecountItems.length} de {recountItems.length}
                    </div>
                    <input
                      type="search"
                      placeholder="Buscar por código, descripción o grupo"
                      value={recountSearch}
                      onChange={event => setRecountSearch(event.target.value)}
                      style={{
                        flex: '1 1 220px',
                        minWidth: '200px',
                        padding: '0.5rem 0.75rem',
                        borderRadius: '0.5rem',
                        border: '1px solid #cbd5f5'
                      }}
                    />
                  </div>
                  {filteredRecountItems.length === 0 ? (
                    <p style={{ color: '#64748b', fontSize: '0.9rem', marginTop: '1rem' }}>
                      No hay resultados que coincidan con la búsqueda actual.
                    </p>
                  ) : (
                    <div className="table-wrapper" style={{ marginTop: '1rem' }}>
                      <table>
                        <thead>
                          <tr>
                            <th>Código</th>
                            <th>Descripción</th>
                            <th>Grupo</th>
                            <th>Stock</th>
                            <th>Motivo</th>
                            <th>Última actualización</th>
                            {canWrite && <th>Acciones</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {filteredRecountItems.map(item => (
                            <tr key={item.id}>
                              <td>{item.code}</td>
                              <td>{item.description}</td>
                              <td>{item.group?.name || 'Sin grupo'}</td>
                              <td>{formatQuantity(item.total)}</td>
                              <td>{formatRecountReasons(item)}</td>
                              <td>{formatUpdatedAt(item.updatedAt)}</td>
                              {canWrite && <td><div className="inline-actions">
                                <button type="button" className="secondary-button" onClick={() => beginRecountEdit(item)}>Editar cantidad</button>
                                <button type="button" onClick={() => confirmRecount(item)} disabled={savingRecount}>Recontado OK</button>
                              </div></td>}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {(activeSection === 'all' || activeSection === 'out-of-stock') && (
            <section className="section-card" id="out-of-stock" tabIndex={-1}>
              <div className="flex-between" style={{ alignItems: 'flex-start', gap: '1rem' }}>
                <div>
                  <h3>Artículos agotados</h3>
                  <p style={{ color: '#475569', marginTop: '-0.5rem' }}>
                    Listado completo de artículos sin unidades disponibles en el inventario consolidado.
                  </p>
                </div>
                <span className="badge">Total: {outOfStockItems.length}</span>
              </div>
              {outOfStockItems.length === 0 ? (
                <p style={{ color: '#64748b', fontSize: '0.9rem', marginTop: '1rem' }}>
                  No hay artículos agotados en este momento.
                </p>
              ) : (
                <>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.75rem',
                      marginTop: '1rem'
                    }}
                  >
                    <div style={{ color: '#64748b', fontSize: '0.85rem' }}>
                      Coincidencias: {filteredOutOfStockItems.length} de {outOfStockItems.length}
                    </div>
                    <input
                      type="search"
                      placeholder="Buscar por código, descripción o grupo"
                      value={outOfStockSearch}
                      onChange={event => {
                        setOutOfStockSearch(event.target.value);
                        setOutOfStockPage(1);
                      }}
                      style={{
                        flex: '1 1 220px',
                        minWidth: '200px',
                        padding: '0.5rem 0.75rem',
                        borderRadius: '0.5rem',
                        border: '1px solid #cbd5f5'
                      }}
                    />
                  </div>
                  {filteredOutOfStockItems.length === 0 ? (
                    <p style={{ color: '#64748b', fontSize: '0.9rem', marginTop: '1rem' }}>
                      No hay resultados que coincidan con la búsqueda actual.
                    </p>
                  ) : (
                    <div className="table-wrapper" style={{ marginTop: '1rem' }}>
                      <table>
                        <thead>
                          <tr>
                            <th>Código</th>
                            <th>Descripción</th>
                            <th>Grupo</th>
                            <th>Stock</th>
                            <th>Última actualización</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paginatedOutOfStockItems.map(item => (
                            <tr key={item.id}>
                              <td>{item.code}</td>
                              <td>{item.description}</td>
                              <td>{item.group?.name || 'Sin grupo'}</td>
                              <td>{formatQuantity(item.total)}</td>
                              <td>{formatUpdatedAt(item.updatedAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <PaginationControls
                        page={outOfStockPage}
                        totalItems={filteredOutOfStockItems.length}
                        onPageChange={setOutOfStockPage}
                        label="artículos agotados"
                      />
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {canManageRequests && (activeSection === 'all' || activeSection === 'withdrawal') && (
            <section className="section-card" id="withdrawal" tabIndex={-1}>
              <div className="flex-between" style={{ alignItems: 'flex-start', gap: '1rem' }}>
                <div>
                  <h3>Artículos sin retiros recientes</h3>
                  <p style={{ color: '#475569', marginTop: '-0.5rem' }}>
                    Artículos con stock actual en cajas, sin incluir locales ni agotados · temporada{' '}
                    {seasonalWithdrawalAlerts.activeSeason} y sin temporada · {WITHDRAWAL_ALERT_DAYS}+ días sin retiros.
                    {' '}Al reponer un artículo agotado, el plazo vuelve a comenzar.
                    {' '}Las fechas que no se pueden confirmar figuran como «Por verificar».
                  </p>
                </div>
                <span className="badge">Total: {withdrawalReviewItems.length}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginTop: '1rem' }}>
                <label htmlFor="withdrawal-search">Buscar artículo</label>
                <input
                  id="withdrawal-search"
                  type="search"
                  placeholder="Código o descripción"
                  value={withdrawalSearch}
                  onChange={event => {
                    setWithdrawalSearch(event.target.value);
                    setWithdrawalPage(1);
                  }}
                  style={{ flex: '1 1 220px', minWidth: 0 }}
                />
                <span style={{ color: '#64748b', fontSize: '0.85rem' }}>
                  Coincidencias: {filteredWithdrawalItems.length} de {withdrawalReviewItems.length}
                </span>
              </div>
              {withdrawalReviewItems.length === 0 ? (
                <p style={{ color: '#64748b', fontSize: '0.9rem', marginTop: '1rem' }}>
                  No hay artículos de la temporada actual sin retirar durante los últimos {WITHDRAWAL_ALERT_DAYS} días.
                </p>
              ) : filteredWithdrawalItems.length === 0 ? (
                <p style={{ color: '#64748b', fontSize: '0.9rem', marginTop: '1rem' }}>
                  No hay artículos que coincidan con la búsqueda.
                </p>
              ) : (
                <div className="table-wrapper" style={{ marginTop: '1rem' }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Código</th>
                        <th>Descripción</th>
                        <th>Temporada</th>
                        <th>Último retiro</th>
                        <th>Inicio del plazo</th>
                        <th>Días con stock sin retirar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedWithdrawalItems.map(item => (
                        <tr key={item.id}>
                          <td>{item.code}</td>
                          <td>{item.description}</td>
                          <td>{item.season}</td>
                          <td>{item.lastWithdrawalAt ? formatUpdatedAt(item.lastWithdrawalAt) : 'Nunca retirado'}</td>
                          <td>{item.withdrawalReferenceAt ? formatUpdatedAt(item.withdrawalReferenceAt) : 'Por verificar'}</td>
                          <td>{item.daysWithoutWithdrawal ?? 'Por verificar'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <PaginationControls
                    page={withdrawalPage}
                    totalItems={filteredWithdrawalItems.length}
                    onPageChange={setWithdrawalPage}
                    label="artículos sin retiros recientes"
                  />
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
