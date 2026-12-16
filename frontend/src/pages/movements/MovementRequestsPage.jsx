import { useCallback, useEffect, useMemo, useState } from 'react';
import useApi from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import LoadingIndicator from '../../components/LoadingIndicator.jsx';
import ErrorMessage from '../../components/ErrorMessage.jsx';
import { ensureQuantity, formatQuantity } from '../../utils/quantity.js';
import StockStatusBadge from '../../components/StockStatusBadge.jsx';
import { formatDateTime24 } from '../../utils/dateTime.js';
import { aggregatePendingByItem, computeTotalStockFromMap, deriveStockStatus } from '../../utils/stockStatus.js';
import { canRequestStockMovement, canViewMovementRequestHistory } from '../../utils/stockPermissions.js';
import {
  MOVEMENT_TYPE_BADGE_CLASS,
  MOVEMENT_TYPE_LABELS,
  resolveMovementType,
  locationTypeSuffix
} from '../../utils/movements.js';

const ORIGIN_PRIORITY = [
  'Guadalupe',
  'Justicia',
  'Arnavia',
  'Flex',
  'Sobrestock Arenal Import',
  'Sobrestock Thibe',
  'Sobrestock General',
  'Sobrestock Thibe Kids'
];

const MOVEMENT_TYPE_OPTIONS = [
  { value: '', label: 'Todos' },
  { value: 'transfer', label: 'Transferencias' },
  { value: 'ingress', label: 'Entradas' },
  { value: 'egress', label: 'Salidas' }
];

const REQUESTS_PAGE_SIZE = 25;

export default function MovementRequestsPage({ localSalesOnly = false }) {
  const api = useApi();
  const { user } = useAuth();
  const permissions = useMemo(() => user?.permissions || [], [user]);
  const isAdmin = user?.role === 'Administrador';
  const hasRestrictedRequesterRole = ['Operador', 'Supervisor'].includes(user?.role);
  const hasRequestPermission = permissions.includes('stock.request');
  const canRequest = canRequestStockMovement(user);
  const [historyDenied, setHistoryDenied] = useState(false);
  const canViewHistory = canViewMovementRequestHistory(user, { localSalesOnly }) && !historyDenied;
  useEffect(() => {
    setHistoryDenied(false);
  }, [user?.id, user?.canViewDepositRequestHistory]);
  const hasRequesterRestrictions = hasRestrictedRequesterRole && hasRequestPermission;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [items, setItems] = useState([]);
  const [allLocations, setAllLocations] = useState([]);
  const [locations, setLocations] = useState([]);
  const [requests, setRequests] = useState([]);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [itemFilter, setItemFilter] = useState('');
  const [itemFilterSearchTerm, setItemFilterSearchTerm] = useState('');
  const [profileFilter, setProfileFilter] = useState('');
  const [requesterFilter, setRequesterFilter] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [dateFilters, setDateFilters] = useState({ from: '', to: '' });
  const [pendingSnapshot, setPendingSnapshot] = useState([]);
  const [resubmittingId, setResubmittingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [itemSearchTerm, setItemSearchTerm] = useState('');
  const [formValues, setFormValues] = useState({
    itemId: '',
    fromLocation: '',
    toLocation: '',
    quantityBoxes: '',
    quantityUnits: '',
    reason: ''
  });
  const [submitting, setSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');

  const refreshRequests = useCallback(async (requestedPage = page) => {
    const query = {
      page: requestedPage,
      limit: REQUESTS_PAGE_SIZE,
      history: 'true',
      scope: localSalesOnly ? 'local-sales' : 'deposits'
    };
    if (localSalesOnly && locationFilter) {
      query.locationId = locationFilter;
    }
    if (statusFilter) {
      query.status = statusFilter;
    }
    if (typeFilter) {
      query.type = typeFilter;
    }
    if (dateFilters.from) {
      query.from = dateFilters.from;
    }
    if (dateFilters.to) {
      query.to = dateFilters.to;
    }
    if (itemFilter) {
      query.itemId = itemFilter;
    }
    if (profileFilter.trim()) {
      query.profile = profileFilter.trim();
    }
    if (requesterFilter) {
      query.requestedBy = requesterFilter;
    }
    const response = await api.get('/stock/requests', {
      query: Object.keys(query).length > 0 ? query : undefined
    });
    if (Array.isArray(response)) {
      return { requests: response, page: 1, total: response.length, totalPages: 1 };
    }
    return {
      requests: Array.isArray(response?.requests) ? response.requests : [],
      page: Number(response?.page) || requestedPage,
      total: Number(response?.total) || 0,
      totalPages: Math.max(1, Number(response?.totalPages) || 1)
    };
  }, [
    api,
    dateFilters.from,
    dateFilters.to,
    itemFilter,
    profileFilter,
    requesterFilter,
    locationFilter,
    localSalesOnly,
    page,
    statusFilter,
    typeFilter
  ]);

  useEffect(() => {
    setPage(1);
  }, [statusFilter, typeFilter, itemFilter, profileFilter, requesterFilter, locationFilter, dateFilters.from, dateFilters.to]);

  const refreshPendingSnapshot = useCallback(async () => {
    if (!canRequest) {
      setPendingSnapshot([]);
      return [];
    }
    try {
      const response = await api.get('/stock/requests', { query: { status: 'pending', scope: 'deposits' } });
      const normalized = Array.isArray(response) ? response : [];
      setPendingSnapshot(normalized);
      return normalized;
    } catch (err) {
      console.warn('No se pudieron cargar solicitudes pendientes', err);
      setPendingSnapshot([]);
      return [];
    }
  }, [api, canRequest]);

  useEffect(() => {
    refreshPendingSnapshot();
  }, [refreshPendingSnapshot]);

  useEffect(() => {
    let active = true;
    const loadMetadata = async () => {
      try {
        const [itemsResponse, locationsResponse] = await Promise.all([
          api.get('/stock/items', { query: { limit: 2000 } }),
          api.get('/stock/locations')
        ]);
        if (!active) return;
        const normalizedItems = Array.isArray(itemsResponse?.items)
          ? itemsResponse.items
          : Array.isArray(itemsResponse)
          ? itemsResponse
          : [];
        setItems(normalizedItems);
        const normalizedLocations = Array.isArray(locationsResponse) ? locationsResponse : [];
        setAllLocations(normalizedLocations);
        setLocations(
          normalizedLocations
            .filter(location => location.status !== 'inactive')
            .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }))
        );
      } catch (err) {
        console.warn('No se pudieron cargar recursos de apoyo', err);
        if (!active) return;
        setItems([]);
        setAllLocations([]);
        setLocations([]);
      }
    };
    if (canRequest) {
      loadMetadata();
    } else {
      setItems([]);
      setAllLocations([]);
      setLocations([]);
    }
    return () => {
      active = false;
    };
  }, [api, canRequest]);

  useEffect(() => {
    if (!itemFilter) {
      return;
    }
    if (!Array.isArray(items) || !items.some(item => item.id === itemFilter)) {
      setItemFilter('');
    }
  }, [itemFilter, items]);

  const originOptions = useMemo(() => {
    const priorityMap = new Map(
      ORIGIN_PRIORITY.map((name, index) => [name.toLowerCase(), index])
    );
    const availableLocations = Array.isArray(locations) ? locations : [];
    const allowedOriginTypes = hasRequesterRestrictions
      ? ['warehouse']
      : ['warehouse', 'externalOrigin'];
    return availableLocations
      .filter(location => allowedOriginTypes.includes(location.type))
      .slice()
      .sort((a, b) => {
        const aName = (a.name || '').toLowerCase();
        const bName = (b.name || '').toLowerCase();
        const aPriority = priorityMap.has(aName) ? priorityMap.get(aName) : Number.MAX_SAFE_INTEGER;
        const bPriority = priorityMap.has(bName) ? priorityMap.get(bName) : Number.MAX_SAFE_INTEGER;
        if (aPriority !== bPriority) {
          return aPriority - bPriority;
        }
        return (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' });
      });
  }, [hasRequesterRestrictions, locations]);

  const pendingMap = useMemo(() => aggregatePendingByItem(pendingSnapshot), [pendingSnapshot]);

  const locationMap = useMemo(() => {
    const map = new Map();
    (Array.isArray(allLocations) ? allLocations : []).forEach(location => {
      map.set(String(location.id), location);
    });
    return map;
  }, [allLocations]);

  const selectedItem = useMemo(
    () => (formValues.itemId ? items.find(item => item.id === formValues.itemId) : null),
    [formValues.itemId, items]
  );

  const sortedItems = useMemo(() => {
    if (!Array.isArray(items)) {
      return [];
    }
    return [...items].sort((a, b) => {
      const codeA = String(a.code || '');
      const codeB = String(b.code || '');
      return codeA.localeCompare(codeB, 'es', { sensitivity: 'base', numeric: true });
    });
  }, [items]);

  const filteredItemFilterOptions = useMemo(() => {
    const query = itemFilterSearchTerm.trim().toLowerCase();
    let base = sortedItems;
    if (query) {
      base = sortedItems.filter(item => {
        const code = String(item.code || '').toLowerCase();
        const description = String(item.description || '').toLowerCase();
        return code.includes(query) || description.includes(query);
      });
    }
    if (itemFilter) {
      const selected = sortedItems.find(item => item.id === itemFilter);
      if (selected && !base.some(item => item.id === selected.id)) {
        return [selected, ...base];
      }
    }
    return base;
  }, [itemFilter, itemFilterSearchTerm, sortedItems]);

  const filteredItems = useMemo(() => {
    const query = itemSearchTerm.trim().toLowerCase();
    let base = sortedItems;
    if (query) {
      base = sortedItems.filter(item => {
        const code = String(item.code || '').toLowerCase();
        const description = String(item.description || '').toLowerCase();
        return code.includes(query) || description.includes(query);
      });
    }
    if (formValues.itemId) {
      const selected = sortedItems.find(item => item.id === formValues.itemId);
      if (selected && !base.some(item => item.id === selected.id)) {
        return [selected, ...base];
      }
    }
    return base;
  }, [formValues.itemId, itemSearchTerm, sortedItems]);

  const currentMovementType = useMemo(() => {
    if (!formValues.fromLocation || !formValues.toLocation) {
      return null;
    }
    const fromLocation = locationMap.get(formValues.fromLocation);
    const toLocation = locationMap.get(formValues.toLocation);
    return resolveMovementType({
      explicitType: null,
      fromType: fromLocation?.type,
      toType: toLocation?.type,
      toIsLocal: toLocation?.isLocal
    });
  }, [formValues.fromLocation, formValues.toLocation, locationMap]);

  const selectedItemStock = useMemo(() => {
    if (!selectedItem || !selectedItem.stock) {
      return [];
    }
    return Object.entries(selectedItem.stock)
      .map(([locationId, quantity]) => {
        const normalized = ensureQuantity(quantity);
        if (normalized.boxes === 0 && normalized.units === 0) {
          return null;
        }
        const location = locationMap.get(locationId);
        if (location?.type && location.type !== 'warehouse') {
          return null;
        }
        return {
          locationId,
          locationName: location?.name || `Depósito ${locationId.slice(-4)}`,
          locationType: location?.type || null,
          quantity: normalized
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.locationName.localeCompare(b.locationName, 'es', { sensitivity: 'base' }));
  }, [locationMap, selectedItem]);

  const itemTotals = useMemo(() => {
    const map = new Map();
    (Array.isArray(items) ? items : []).forEach(item => {
      map.set(item.id, computeTotalStockFromMap(item.stock));
    });
    return map;
  }, [items]);

  const itemStatuses = useMemo(() => {
    const map = new Map();
    itemTotals.forEach((total, itemId) => {
      const pendingInfo = pendingMap.get(itemId);
      map.set(itemId, deriveStockStatus(total, pendingInfo));
    });
    return map;
  }, [itemTotals, pendingMap]);

  const requesterOptions = useMemo(() => {
    const map = new Map();
    (Array.isArray(requests) ? requests : []).forEach(request => {
      const requester = request.requestedBy;
      if (requester?.id) {
        const label = requester.username || requester.email || requester.id;
        map.set(requester.id, label);
      }
    });
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [requests]);

  const profileOptions = useMemo(() => {
    const set = new Set();
    (Array.isArray(requests) ? requests : []).forEach(request => {
      if (request.requestedBy?.role) {
        set.add(request.requestedBy.role);
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
  }, [requests]);

  useEffect(() => {
    if (!requesterFilter) {
      return;
    }
    if (!requesterOptions.some(option => option.id === requesterFilter)) {
      setRequesterFilter('');
    }
  }, [requesterFilter, requesterOptions]);

  useEffect(() => {
    let active = true;
    const loadRequests = async () => {
      setLoading(true);
      setError(null);
      try {
        const result = await refreshRequests();
        if (!active) return;
        setRequests(result.requests);
        setPagination({ total: result.total, totalPages: result.totalPages });
        if (result.page !== page) setPage(result.page);
      } catch (err) {
        if (!active) return;
        if (!isAdmin && err.status === 403) {
          setHistoryDenied(true);
          setRequests([]);
          setPagination({ total: 0, totalPages: 1 });
        }
        setError(err);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };
    if (canRequest && canViewHistory) {
      loadRequests();
    } else {
      setLoading(false);
      setRequests([]);
      setPagination({ total: 0, totalPages: 1 });
    }
    return () => {
      active = false;
    };
  }, [canRequest, canViewHistory, isAdmin, page, refreshRequests]);

  const handleFormChange = event => {
    const { name, value } = event.target;
    setFormValues(prev => ({ ...prev, [name]: value }));
  };

  const handleDateFilterChange = event => {
    const { name, value } = event.target;
    setDateFilters(prev => ({ ...prev, [name]: value }));
  };

  const availableDestinations = useMemo(() => {
    const allowedDestinationTypes = ['warehouse', 'external'];
    if (!Array.isArray(locations)) {
      return [];
    }
    return locations.filter(location => allowedDestinationTypes.includes(location.type));
  }, [locations]);

  const handleSubmit = async event => {
    event.preventDefault();
    if (!canRequest) return;
    setSubmitting(true);
    setError(null);
    setSuccessMessage('');
    try {
      const boxes = formValues.quantityBoxes === '' ? 0 : Number(formValues.quantityBoxes);
      const units = formValues.quantityUnits === '' ? 0 : Number(formValues.quantityUnits);

      if ((!Number.isFinite(boxes) || boxes < 0) || (!Number.isFinite(units) || units < 0)) {
        setError('Las cantidades de cajas y unidades deben ser números válidos mayores o iguales a 0.');
        setSubmitting(false);
        return;
      }

      if (boxes === 0 && units === 0) {
        setError('Debe indicar al menos una cantidad en cajas o unidades.');
        setSubmitting(false);
        return;
      }

      if (!formValues.fromLocation || !formValues.toLocation) {
        setError('Debe seleccionar ubicaciones de origen y destino.');
        setSubmitting(false);
        return;
      }

      if (formValues.fromLocation === formValues.toLocation) {
        setError('La ubicación de origen y destino no pueden ser la misma.');
        setSubmitting(false);
        return;
      }

      const fromLocation = locationMap.get(String(formValues.fromLocation));
      const toLocation = locationMap.get(String(formValues.toLocation));

      if (hasRequesterRestrictions) {
        const isFromWarehouse = fromLocation?.type === 'warehouse';
        const isToAllowed = ['warehouse', 'external'].includes(toLocation?.type);
        if (!isFromWarehouse || !isToAllowed) {
          setError(
            'Como operador o supervisor solo puede solicitar transferencias desde depósitos internos hacia depósitos internos o externos.'
          );
          setSubmitting(false);
          return;
        }
      }

      const payload = {
        itemId: formValues.itemId,
        fromLocation: formValues.fromLocation,
        toLocation: formValues.toLocation,
        quantity: {
          boxes,
          units
        },
        reason: formValues.reason
      };

      await api.post('/stock/request', payload);
      setSuccessMessage('Solicitud registrada correctamente.');
      setFormValues(prev => ({
        ...prev,
        reason: '',
        quantityBoxes: '',
        quantityUnits: ''
      }));
      setPage(1);
      if (canViewHistory) {
        const refreshed = await refreshRequests(1);
        setRequests(refreshed.requests);
        setPagination({ total: refreshed.total, totalPages: refreshed.totalPages });
      }
      await refreshPendingSnapshot();
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResubmit = async request => {
    if (!canRequest || !isAdmin) return;
    setResubmittingId(request.id);
    setError(null);
    setSuccessMessage('');
    try {
      await api.post(`/stock/request/${request.id}/resubmit`);
      setSuccessMessage('Solicitud reenviada correctamente.');
      const refreshed = await refreshRequests();
      setRequests(refreshed.requests);
      setPagination({ total: refreshed.total, totalPages: refreshed.totalPages });
      await refreshPendingSnapshot();
    } catch (err) {
      setError(err);
    } finally {
      setResubmittingId(null);
    }
  };

  const handleDelete = async request => {
    if (!isAdmin) return;
    const confirmed = window.confirm('¿Está seguro de que desea eliminar esta solicitud?');
    if (!confirmed) return;

    setDeletingId(request.id);
    setError(null);
    setSuccessMessage('');
    try {
      await api.delete(`/stock/request/${request.id}`);
      setRequests(prev => prev.filter(item => item.id !== request.id));
      setPendingSnapshot(prev => prev.filter(item => item.id !== request.id));
      setPagination(prev => ({
        total: Math.max(0, prev.total - 1),
        totalPages: Math.max(1, Math.ceil(Math.max(0, prev.total - 1) / REQUESTS_PAGE_SIZE))
      }));
      if (requests.length === 1 && page > 1) setPage(current => current - 1);
    } catch (err) {
      setError(err);
    } finally {
      setDeletingId(null);
    }
  };

  if (!canRequest) {
    return <ErrorMessage error="No cuenta con permisos para solicitar movimientos." />;
  }

  return (
    <div>
      <h2>{localSalesOnly ? 'Solicitudes Locales' : 'Solicitudes Depósitos'}</h2>
      <p style={{ color: '#475569', marginTop: '-0.4rem' }}>
        {localSalesOnly
          ? 'Consulte el historial de movimientos generados automáticamente desde Venta desde Local.'
          : 'Genere solicitudes de transferencia de stock entre depósitos. Las solicitudes serán ejecutadas luego de la aprobación.'}
      </p>

      {error && <ErrorMessage error={error} />}
      {successMessage && <div className="success-message">{successMessage}</div>}

      {!localSalesOnly && <div className="section-card">
        <h3>Nueva solicitud</h3>
        <form className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }} onSubmit={handleSubmit}>
          <div className="input-group">
            <label htmlFor="itemId">Artículo *</label>
            <input
              id="itemSearch"
              type="search"
              placeholder="Buscar por código o descripción"
              value={itemSearchTerm}
              onChange={event => setItemSearchTerm(event.target.value)}
              aria-label="Buscar artículo"
              style={{ marginBottom: '0.5rem' }}
            />
            <select id="itemId" name="itemId" value={formValues.itemId} onChange={handleFormChange} required>
              <option value="">Seleccione artículo</option>
              {filteredItems.map(item => (
                <option key={item.id} value={item.id}>
                  {item.code} · {item.description}
                </option>
              ))}
            </select>
            {itemSearchTerm.trim() && filteredItems.length === 0 && (
              <p style={{ color: '#64748b', fontSize: '0.85rem', marginTop: '0.25rem' }}>
                No hay artículos que coincidan con la búsqueda.
              </p>
            )}
          </div>
          {formValues.itemId && (
            <div className="input-group" style={{ gridColumn: '1 / -1' }}>
              <label>Stock disponible por depósito</label>
              {selectedItemStock.length > 0 ? (
                <ul className="stock-summary-list">
                  {selectedItemStock.map(entry => (
                    <li key={entry.locationId} className="stock-summary-item">
                      <span className="stock-summary-location">
                        {entry.locationName}
                        {locationTypeSuffix(entry.locationType)}
                      </span>
                      <span className="stock-summary-quantity">{formatQuantity(entry.quantity)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="stock-summary-empty">No hay stock registrado para este artículo.</p>
              )}
            </div>
          )}
          <div className="input-group">
            <label htmlFor="fromLocation">Ubicación origen *</label>
            <select
              id="fromLocation"
              name="fromLocation"
              value={formValues.fromLocation}
              onChange={handleFormChange}
              required
            >
              <option value="">Seleccione origen</option>
              {originOptions.map(location => (
                <option key={location.id} value={location.id}>
                  {location.name}
                  {locationTypeSuffix(location.type)}
                </option>
              ))}
            </select>
          </div>
          <div className="input-group">
            <label htmlFor="toLocation">Ubicación destino *</label>
            <select
              id="toLocation"
              name="toLocation"
              value={formValues.toLocation}
              onChange={handleFormChange}
              required
            >
              <option value="">Seleccione destino</option>
              {availableDestinations.map(location => (
                <option key={location.id} value={location.id}>
                  {location.name}
                  {locationTypeSuffix(location.type)}
                </option>
              ))}
            </select>
          </div>
          <div className="input-group">
            <label htmlFor="quantityBoxes">Cajas</label>
            <input
              id="quantityBoxes"
              name="quantityBoxes"
              type="number"
              min="0"
              value={formValues.quantityBoxes}
              onChange={handleFormChange}
            />
          </div>
          <div className="input-group">
            <label htmlFor="quantityUnits">Unidades</label>
            <div className="quantity-with-flag">
              <input
                id="quantityUnits"
                name="quantityUnits"
                type="number"
                min="0"
                value={formValues.quantityUnits}
                onChange={handleFormChange}
              />
              {currentMovementType && (
                <span
                  className={`badge ${
                    MOVEMENT_TYPE_BADGE_CLASS[currentMovementType] || MOVEMENT_TYPE_BADGE_CLASS.transfer
                  }`}
                >
                  {MOVEMENT_TYPE_LABELS[currentMovementType]}
                </span>
              )}
            </div>
          </div>
          <div className="input-group" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="reason">Motivo</label>
            <textarea id="reason" name="reason" value={formValues.reason} onChange={handleFormChange} rows={2} />
          </div>
          <div>
            <button type="submit" disabled={submitting}>
              {submitting ? 'Enviando...' : 'Registrar solicitud'}
            </button>
          </div>
        </form>
      </div>}

      {canViewHistory && <div className="section-card">
        <div className="flex-between" style={{ alignItems: 'flex-end', gap: '1rem', flexWrap: 'wrap' }}>
          <h3>{localSalesOnly ? 'Historial de ventas locales' : 'Solicitudes registradas'}</h3>
          <div className="inline-actions" style={{ gap: '0.75rem', flexWrap: 'wrap' }}>
            {localSalesOnly && (
              <div className="input-group" style={{ minWidth: '200px' }}>
                <label htmlFor="locationFilter">Local</label>
                <select
                  id="locationFilter"
                  value={locationFilter}
                  onChange={event => setLocationFilter(event.target.value)}
                >
                  <option value="">Todos los locales</option>
                  {allLocations.filter(location => location.isLocal).map(location => (
                    <option key={location.id} value={location.id}>{location.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="input-group" style={{ minWidth: '150px' }}>
              <label htmlFor="statusFilter">Estado</label>
              <select id="statusFilter" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
                <option value="">Todas</option>
                <option value="pending">Pendientes</option>
                <option value="approved">Aprobadas</option>
                <option value="executed">Ejecutadas</option>
                <option value="rejected">Rechazadas</option>
              </select>
            </div>
            <div className="input-group" style={{ minWidth: '180px' }}>
              <label htmlFor="typeFilter">Tipo de movimiento</label>
              <select id="typeFilter" value={typeFilter} onChange={event => setTypeFilter(event.target.value)}>
                {MOVEMENT_TYPE_OPTIONS.map(option => (
                  <option key={option.value || 'all'} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="input-group" style={{ minWidth: '220px' }}>
              <label htmlFor="itemFilterSearch">Buscar artículo</label>
              <input
                id="itemFilterSearch"
                type="search"
                placeholder="Código o descripción"
                value={itemFilterSearchTerm}
                onChange={event => setItemFilterSearchTerm(event.target.value)}
              />
            </div>
            <div className="input-group" style={{ minWidth: '220px' }}>
              <label htmlFor="itemFilter">Artículo</label>
              <select id="itemFilter" value={itemFilter} onChange={event => setItemFilter(event.target.value)}>
                <option value="">Todos</option>
                {filteredItemFilterOptions.map(item => (
                  <option key={item.id} value={item.id}>
                    {item.code} · {item.description}
                  </option>
                ))}
              </select>
            </div>
            {itemFilterSearchTerm.trim() && filteredItemFilterOptions.length === 0 && (
              <p className="input-helper">No hay artículos que coincidan con la búsqueda.</p>
            )}
            <div className="input-group" style={{ minWidth: '200px' }}>
              <label htmlFor="profileFilter">Perfil</label>
              <input
                id="profileFilter"
                type="search"
                placeholder="Rol o perfil"
                value={profileFilter}
                onChange={event => setProfileFilter(event.target.value)}
                list="profileFilterOptions"
              />
              {profileOptions.length > 0 && (
                <datalist id="profileFilterOptions">
                  {profileOptions.map(profile => (
                    <option key={profile} value={profile} />
                  ))}
                </datalist>
              )}
            </div>
            <div className="input-group" style={{ minWidth: '200px' }}>
              <label htmlFor="requesterFilter">Solicitante</label>
              <select
                id="requesterFilter"
                value={requesterFilter}
                onChange={event => setRequesterFilter(event.target.value)}
              >
                <option value="">Todos</option>
                {requesterOptions.map(option => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="input-group" style={{ minWidth: '160px' }}>
              <label htmlFor="fromDate">Desde</label>
              <input
                id="fromDate"
                type="date"
                name="from"
                value={dateFilters.from}
                onChange={handleDateFilterChange}
              />
            </div>
            <div className="input-group" style={{ minWidth: '160px' }}>
              <label htmlFor="toDate">Hasta</label>
              <input
                id="toDate"
                type="date"
                name="to"
                value={dateFilters.to}
                onChange={handleDateFilterChange}
              />
            </div>
          </div>
        </div>
        {!localSalesOnly && <div className="origin-legend" style={{ marginTop: '0.75rem' }}>
          <strong>Orígenes preferidos:</strong>
          {ORIGIN_PRIORITY.map(name => (
            <span key={name} className="badge">
              {name}
            </span>
          ))}
        </div>}
        {loading ? (
          <LoadingIndicator message="Buscando solicitudes..." />
        ) : requests.length === 0 ? (
          <p style={{ color: '#64748b' }}>No hay solicitudes registradas con el filtro seleccionado.</p>
        ) : (
          <>
          <div className="table-wrapper table-wrapper--compact" style={{ marginTop: '1rem' }}>
            <table>
              <thead>
                <tr>
                  <th>Artículo</th>
                  <th>Origen</th>
                  <th>Destino</th>
                  <th>Cantidad</th>
                  <th>Motivo</th>
                  <th>Disponibilidad</th>
                  <th>Estado</th>
                  <th>Solicitado por</th>
                  <th>Fecha</th>
                  {!localSalesOnly && isAdmin && <th>Acciones</th>}
                </tr>
              </thead>
              <tbody>
                {requests.map(request => {
                  const itemId = request.item?.id || request.itemId;
                  const stockStatus = itemStatuses.get(itemId);
                  const movementType = resolveMovementType({
                    explicitType: request.type,
                    fromType: request.fromLocation?.type,
                    toType: request.toLocation?.type,
                    toIsLocal: request.toLocation?.isLocal
                  });
                  const movementBadgeClass =
                    MOVEMENT_TYPE_BADGE_CLASS[movementType] || MOVEMENT_TYPE_BADGE_CLASS.transfer;
                  const movementLabel = MOVEMENT_TYPE_LABELS[movementType] || MOVEMENT_TYPE_LABELS.transfer;
                  return (
                    <tr key={request.id}>
                      <td>{request.item?.code || request.itemId}</td>
                      <td>{request.fromLocation?.name || '-'}</td>
                      <td>{request.toLocation?.name || '-'}</td>
                      <td>
                        <div className="quantity-with-flag">
                          <span>{formatQuantity(request.quantity)}</span>
                          <span className={`badge ${movementBadgeClass}`}>{movementLabel}</span>
                        </div>
                      </td>
                      <td title={request.reason || 'Sin motivo'} style={{ maxWidth: '220px' }}>
                        {request.reason ? request.reason : <span style={{ color: '#94a3b8' }}>Sin motivo</span>}
                      </td>
                      <td>
                        {stockStatus ? (
                          <div className="stock-status-cell">
                            <StockStatusBadge status={stockStatus} />
                            {stockStatus.pendingCount > 0 && (
                              <span className="stock-status-note">
                                {stockStatus.pendingCount === 1
                                  ? '1 solicitud pendiente'
                                  : `${stockStatus.pendingCount} solicitudes pendientes`}
                              </span>
                            )}
                          </div>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td>
                        <span className={`badge ${request.status}`}>{request.status}</span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
                          <span>{request.requestedBy?.username || 'N/D'}</span>
                          {request.requestedBy?.role && (
                            <span style={{ color: '#64748b', fontSize: '0.85rem' }}>
                              {request.requestedBy.role}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>{formatDateTime24(request.requestedAt)}</td>
                      {!localSalesOnly && isAdmin && (
                        <td>
                          {request.status === 'rejected' && (
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => handleResubmit(request)}
                            disabled={resubmittingId === request.id}
                          >
                            {resubmittingId === request.id ? 'Reenviando...' : 'Reenviar'}
                          </button>
                          )}
                          {isAdmin && (
                          <button
                            type="button"
                            className="danger-button"
                            style={{ marginLeft: '0.5rem' }}
                            onClick={() => handleDelete(request)}
                            disabled={deletingId === request.id}
                          >
                            {deletingId === request.id ? 'Eliminando...' : 'Eliminar'}
                          </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="pagination-controls" aria-label="Paginación de solicitudes">
            <button
              type="button"
              className="secondary-button"
              disabled={page <= 1 || loading}
              onClick={() => setPage(current => Math.max(1, current - 1))}
            >
              Anterior
            </button>
            <span>
              Página {page} de {pagination.totalPages} · {pagination.total} solicitudes
            </span>
            <button
              type="button"
              className="secondary-button"
              disabled={page >= pagination.totalPages || loading}
              onClick={() => setPage(current => Math.min(pagination.totalPages, current + 1))}
            >
              Siguiente
            </button>
          </div>
          </>
        )}
      </div>}
    </div>
  );
}
