import { Hash, Package } from 'lucide-react';

import { SectionHeader, Table } from '@/design-system';

const HIGHLIGHT_CODES = new Set(['VTE', 'LOC']);

export default function AffaireArticlesSection({ articles = [] }) {
  const fournisseurs = [...new Set(articles.map((article) => article.fournisseur).filter(Boolean))];

  return (
    <section className={`detail-section${articles.length === 0 ? ' is-empty' : ''}`}>
      <SectionHeader
        className="detail-section-title"
        icon={<Package size={15} />}
        title="Articles"
        count={articles.length}
      />
      {articles.length === 0 ? (
        <p className="detail-empty">Aucun article — importez un BL pour alimenter cette liste</p>
      ) : (
        <div className="articles-table-wrapper">
          <Table className="articles-table">
            <thead>
              <tr>
                <th className="art-col-code">Réf.</th>
                <th className="art-col-desc">Désignation</th>
                <th className="art-col-qty">Qté</th>
                <th className="art-col-fournisseur">Fournisseur</th>
              </tr>
            </thead>
            <tbody>
              {articles.map((item, index) => (
                <tr
                  key={index}
                  className={
                    HIGHLIGHT_CODES.has(item.code) ? 'article-row highlight' : 'article-row'
                  }
                >
                  <td className="art-code">
                    <Hash size={11} />
                    <span>{item.code || '—'}</span>
                  </td>
                  <td className="art-desc">{item.description || '—'}</td>
                  <td className="art-qty">{item.quantity ?? '—'}</td>
                  <td className="art-fournisseur">{item.fournisseur || '—'}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="articles-summary">
            <span>
              {articles.length} article{articles.length > 1 ? 's' : ''}
            </span>
            {fournisseurs.length > 0 && (
              <span className="articles-fournisseurs">
                {fournisseurs.length} fournisseur{fournisseurs.length > 1 ? 's' : ''} :{' '}
                {fournisseurs.join(', ')}
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
