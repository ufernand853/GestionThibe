import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import useApi from '../../hooks/useApi.js';
import { mapDistributionScale } from '../../utils/distributionScale.js';

export default function SavedDistributionScale({ variants, unitsPerBox, onLoad, autoLoad = false, canAutoLoad }) {
  const api = useApi();
  const sourceId = variants[0]?.sourceItemId || variants[0]?.itemId;
  const request = useRef(0);
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;
  const canAutoLoadRef = useRef(canAutoLoad);
  canAutoLoadRef.current = canAutoLoad;
  const [versions, setVersions] = useState([]);
  const [selected, setSelected] = useState('');
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    setVersions([]);
    setSelected('');
    setSource('');
    setBusy(false);
    setError('');
    setMessage('');
    if (autoLoad && sourceId) load({ applyCurrent: true });
    return () => { request.current += 1; };
  }, [api, sourceId, autoLoad, unitsPerBox]);

  async function load(options) {
    const applyCurrent = options?.applyCurrent === true;
    const token = ++request.current;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const target = await api.get(`/stock-distribution/items/${sourceId}`);
      const effective = target.effective;
      const owner = !effective || effective.source.scope === 'items' ? target
        : await api.get(`/stock-distribution/groups/${effective.source.id}`);
      if (token !== request.current) return;
      const key = (scope, id, revision) => `${scope}:${id}:${revision}`;
      const current = effective ? {
        key: key(effective.source.scope, effective.source.id, effective.revision),
        revision: effective.revision, config: effective.config, current: true, source: effective.source.name
      } : null;
      const previous = [
        ...(effective?.source.scope === 'groups' ? [{ owner, ...effective.source }] : []),
        { owner: target, scope: 'items', id: sourceId, name: target.targetName }
      ].flatMap(({ owner: record, scope, id, name }) => (record.history || [])
        .filter(row => row.config?.mode === 'scale')
        .map(row => ({ ...row, key: key(scope, id, row.revision), source: name })))
        .filter(row => row.key !== current?.key)
        .sort((a, b) => new Date(b.at) - new Date(a.at));
      const available = [...(current ? [current] : []), ...previous];
      if (!available.length) {
        if (applyCurrent) {
          setVersions([]);
          setMessage('Este artículo todavía no tiene una distribución guardada. Podés cargarla desde Parametrizar este artículo.');
          return;
        }
        throw new Error('No hay una escala guardada para este artículo ni sus grupos.');
      }
      setVersions(available);
      setSelected(available[0].key);
      setSource(effective?.source.name || target.targetName);
      if (applyCurrent && current?.config.mode === 'scale' && canAutoLoadRef.current?.() !== false) {
        onLoadRef.current(mapDistributionScale(current.config, variants, unitsPerBox));
        setMessage(`Escala de ${current.source}, versión ${current.revision}, cargada. Revisá la distribución antes de aplicarla.`);
      }
    } catch (err) {
      if (token === request.current) setError(err.message);
    } finally {
      if (token === request.current) setBusy(false);
    }
  }

  function useScale() {
    setError('');
    setMessage('');
    try {
      const version = versions.find(row => row.key === selected);
      onLoadRef.current(mapDistributionScale(version?.config, variants, unitsPerBox));
      setMessage(`Escala cargada de ${version.source}, versión ${version.revision}. Revisá las cajas antes de aplicarla.`);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <div className="inline-actions">
        <button type="button" className="secondary-button" onClick={load} disabled={busy || !sourceId}>
          {busy ? 'Buscando regla…' : 'Buscar escala guardada'}
        </button>
        <Link to={`/shopify/distribution?itemId=${sourceId}`}>Parametrizar este artículo</Link>
      </div>
      {versions.length > 0 && (
        <div className="inline-actions">
          <label>
            Escala de {source}
            <select value={selected} onChange={event => { setSelected(event.target.value); setMessage(''); }}>
              {versions.map(row => <option key={row.key} value={row.key}>
                {row.source} · versión {row.revision}{row.current ? ' · actual' : ' · anterior'}
              </option>)}
            </select>
          </label>
          <button type="button" className="secondary-button" onClick={useScale}>Usar esta escala</button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
