import { Hash, LinkIcon, Package } from 'lucide-react';
import { useMemo } from 'react';

import { Table, Tooltip } from '@/design-system';

import { STATUS_COLORS } from '../../constants/colors';
import { groupBpItemsBySectionMap } from '../../utils/bpItemsGrouping';

const isLinked = (item) => item.matchStatus === 'matched' || item.matchStatus === 'manual';

export default function AffaireBpMaterielSection({ items = [] }) {
  const groupedBySection = useMemo(() => {
    const sections = {};
    for (const item of items) {
      const sec = item.section || 'Autre';
      if (!sections[sec]) sections[sec] = [];
      sections[sec].push(item);
    }
    return groupBpItemsBySectionMap(sections);
  }, [items]);

  if (items.length === 0) return null;

  const linkedCount = items.filter(isLinked).length;
  const allLinked = linkedCount === items.length;

  return (
    <section className="detail-section">
      <h3 className="detail-section-title">
        <Package size={15} /> Matériel BP
        <span className="section-count">{items.length}</span>
        <span
          className="bp-match-badge u-dyn-padding u-dyn-background u-dyn-color"
          style={{
            marginLeft: 8,
            fontSize: 11,
            '--u-padding': '2px 8px',
            borderRadius: 10,
            '--u-background': allLinked
              ? 'var(--theme-success-bg-strong)'
              : 'var(--btn-warning-bg)',
            '--u-color': allLinked ? 'var(--theme-success-text-alt)' : 'var(--theme-warning-text)',
          }}
        >
          {linkedCount}/{items.length} liés au matériel
        </span>
      </h3>
      <div className="bp-items-wrapper">
        {Object.entries(groupedBySection).map(([section, sectionItems]) => (
          <div key={section} className="bp-section-group">
            <div
              className="bp-section-title u-dyn-padding u-dyn-background u-dyn-color"
              style={{
                fontSize: 12,
                fontWeight: 600,
                '--u-padding': '6px 10px',
                '--u-background': 'var(--theme-bg-tertiary)',
                borderRadius: 6,
                marginBottom: 6,
                '--u-color': 'var(--theme-text-secondary)',
                textTransform: 'uppercase',
                letterSpacing: '0.5px',
              }}
            >
              {section}{' '}
              <span className="u-opacity-70" style={{ fontWeight: 400 }}>
                ({sectionItems.length})
              </span>
            </div>
            <Table className="articles-table">
              <thead>
                <tr>
                  <th className="art-col-code">Réf.</th>
                  <th className="art-col-desc">Désignation</th>
                  <th className="art-col-qty">Qté</th>
                  <th style={{ width: 100 }}>Matériel</th>
                </tr>
              </thead>
              <tbody>
                {sectionItems.map((item) => (
                  <tr key={item.id} className="article-row">
                    <td className="art-code">
                      <Hash size={11} />
                      <span>{item.reference || '—'}</span>
                    </td>
                    <td className="art-desc">{item.description || '—'}</td>
                    <td className="art-qty">
                      {item.quantity ?? '—'}
                      {item._groupedCount > 1 && (
                        <Tooltip
                          content={`${item._groupedCount} lignes identiques fusionnées (sérialisés)`}
                        >
                          <span
                            className="u-dyn-padding u-dyn-background u-dyn-color"
                            style={{
                              marginLeft: 4,
                              fontSize: 10,
                              '--u-padding': '1px 5px',
                              borderRadius: 8,
                              '--u-background': 'var(--theme-bg-tertiary)',
                              '--u-color': 'var(--theme-text-secondary)',
                              fontWeight: 500,
                            }}
                          >
                            ×{item._groupedCount}
                          </span>
                        </Tooltip>
                      )}
                    </td>
                    <td>
                      {isLinked(item) ? (
                        <span
                          className="u-dyn-gap u-dyn-color"
                          title={item.catalogName || item.catalogReference}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            '--u-gap': '3px',
                            fontSize: 11,
                            '--u-color': 'var(--theme-success-text-alt)',
                            fontWeight: 500,
                          }}
                        >
                          <LinkIcon size={11} /> {item.catalogReference || 'Lié'}
                        </span>
                      ) : (
                        <span
                          className={STATUS_COLORS.warningDark ? 'u-dyn-color' : undefined}
                          style={{ fontSize: 11, '--u-color': STATUS_COLORS.warningDark }}
                        >
                          Non lié
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        ))}
        <div className="articles-summary">
          <span>
            {items.length} matériel{items.length > 1 ? 's' : ''}
          </span>
          <span>
            {linkedCount} lié{linkedCount > 1 ? 's' : ''}
          </span>
        </div>
      </div>
    </section>
  );
}
