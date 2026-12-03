import { useEffect, useRef, useState } from 'react';
import useApi from '../../hooks/useApi.js';
import ErrorMessage from '../../components/ErrorMessage.jsx';
import { formatDateTime24 } from '../../utils/dateTime.js';
import { distributionStockImportError, stockLocationLabel, stockToDistributionInputs } from '../../utils/distributionStock.js';

export default function ArticleDistributionStock({ itemId, config, disabled, onUseStock, onStockLoaded }) {
  const api = useApi();
  const [stock, setStock] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const requestId = useRef(0);
  const activeItem = useRef(itemId);
  activeItem.current = itemId;
  const onStockLoadedRef = useRef(onStockLoaded);
  onStockLoadedRef.current = onStockLoaded;
  const showActions = typeof onUseStock === 'function';
  const headingId = `sd-current-stock-${itemId}`;

  useEffect(() => {
    const request = ++requestId.current;
    setLoading(true);
    setError('');
    setStock(current => current?.itemId === itemId ? current : null);
    api.get(`/stock-distribution/items/${itemId}/stock`).then(response => {
      if (request !== requestId.current || activeItem.current !== itemId) return;
      if (response.itemId !== itemId) throw new Error('La respuesta de stock no corresponde al artículo seleccionado. Volvé a consultar.');
      setStock(response);
      onStockLoadedRef.current?.(response);
    }).catch(err => {
      if (request !== requestId.current || activeItem.current !== itemId) return;
      setError(err.message);
      setStock(null);
    }).finally(() => { if (request === requestId.current) setLoading(false); });
    return () => { requestId.current += 1; };
  }, [api, itemId, refresh]);

  return (
    <section className="section-card sd-current-stock" aria-labelledby={headingId}>
      <div className="sd-section-title"><div><h3 id={headingId}>Stock actual del artículo</h3>
        {stock && <p className="sd-muted"><strong>{stock.code}</strong>{stock.sku && stock.sku !== stock.code ? ` · SKU ${stock.sku}` : ''} · {stock.description}</p>}
      </div><button type="button" className="secondary-button" onClick={() => setRefresh(value => value + 1)} disabled={loading || disabled}>Actualizar stock</button></div>
      <p className="sd-muted">Stock registrado por ubicación. Las solicitudes pendientes no están descontadas; estas cantidades no representan disponibilidad reservada.</p>
      {loading && <p role="status">{stock ? 'Actualizando stock…' : 'Consultando stock del artículo…'}</p>}
      <ErrorMessage error={error} />
      {stock && <>
        <p className="sd-stock-date">Consulta: {formatDateTime24(stock.readAt)} · Unidades por caja de la ficha: {stock.unitsPerBox ?? 'Sin dato'}</p>
        {stock.locations?.length ? <div className="sd-table-scroll"><table><thead><tr>
          <th>Ubicación</th><th>Tipo / estado</th><th>Cajas registradas</th><th>Unidades sueltas</th><th>Equivalente total en unidades</th>{showActions && <th>Para la simulación</th>}
        </tr></thead><tbody>{stock.locations.map(location => {
          const reason = showActions ? distributionStockImportError(stock, location, config) : '';
          return <tr key={location.locationId}>
            <td>{location.locationName}</td><td><span className="sd-location-type">{stockLocationLabel(location)}</span></td>
            <td>{location.boxes}</td><td>{location.units}</td><td>{location.totalUnits ?? 'Sin conversión'}{location.unitsInBoxes === null && <span className="sd-stock-cell-note">Faltan unidades por caja</span>}</td>
            {showActions && <td>{location.usableForSimulation && location.type === 'warehouse' && !location.isLocal && location.status === 'active' ? <>
              <button type="button" className="secondary-button" disabled={Boolean(reason) || disabled || loading} onClick={() => {
                if (!reason && !disabled && !loading && activeItem.current === stock.itemId) onUseStock(stockToDistributionInputs(stock, location, config));
              }}>Usar stock de {location.locationName}</button>
              {reason && <span className="sd-stock-cell-note">{reason}</span>}
            </> : <span className="sd-muted">Solo consulta</span>}</td>}
          </tr>;
        })}</tbody></table></div> : <p>No hay stock registrado por ubicación para este artículo.</p>}
        <p className="sd-stock-footnote">Antes de usar las cajas {showActions ? 'en la simulación' : 'para calcular el saldo online'}, verificá cuáles siguen cerradas y qué escala corresponde a su lote. El stock registrado no distingue cajas abiertas de cerradas.</p>
      </>}
    </section>
  );
}
