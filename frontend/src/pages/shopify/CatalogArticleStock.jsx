import { Link } from 'react-router-dom';
import ArticleDistributionStock from './ArticleDistributionStock.jsx';
import { mergeCatalogStock } from '../../utils/catalogStock.js';
import './StockDistributionPage.css';

export default function CatalogArticleStock({ model, update }) {
  const sources = new Map();
  if (model.principal?.id) sources.set(model.principal.id, model.principal);
  model.variants.forEach(row => {
    const id = row.sourceItemId || row.itemId;
    if (row.item && !sources.has(id)) sources.set(id, row.item);
  });
  return (
    <div className="stock-distribution catalog-current-stock">
      {[...sources].map(([id, item]) => <div key={id}>
        <ArticleDistributionStock itemId={id} onStockLoaded={stock => {
          update(current => current ? mergeCatalogStock(current, stock) : current);
        }} />
        <p className="sd-muted"><Link className="sd-link" to={`/shopify/distribution?itemId=${id}`}>
          Configurar colores, talles y reparto de {item.sku || item.code}
        </Link></p>
      </div>)}
    </div>
  );
}
