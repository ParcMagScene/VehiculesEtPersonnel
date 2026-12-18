import { Clock, FileText, Trash2 } from 'lucide-react';

import { Button, SectionHeader, Tooltip } from '@/design-system';

import { STATUS } from '../../constants';
import { formatDateSimple } from '../../utils/formatUtils';
import { triggerOnEnterSpace } from './affaireDetailUtils';

function parseParsedData(bl) {
  let pd = bl.parsedData || bl.parsed_data;
  if (typeof pd === 'string') {
    try {
      pd = JSON.parse(pd);
    } catch {
      pd = null;
    }
  }
  return pd;
}

export default function AffaireBlImportsSection({
  blImports = [],
  editable = false,
  onOpen,
  onDelete,
}) {
  if (blImports.length === 0) return null;

  return (
    <section className="detail-section">
      <SectionHeader
        className="detail-section-title"
        icon={<FileText size={15} />}
        title="BL / BP importés"
        count={blImports.length}
      />
      <div className="bl-imports-list">
        {blImports.map((bl) => {
          const pd = parseParsedData(bl);
          const sectionsCount = pd?.sections?.length || 0;
          const itemsCount = pd?.items?.length || 0;
          const docLabel =
            pd?.docTypeLabel || (bl.affaireType === 'Vente' ? 'BL Vente' : 'Bon de Préparation');
          return (
            <div
              key={bl.id}
              className="bl-import-card"
              role={bl.filePath ? 'button' : undefined}
              tabIndex={bl.filePath ? 0 : undefined}
              style={{ cursor: bl.filePath ? 'pointer' : 'default' }}
              onClick={bl.filePath ? () => onOpen?.(bl) : undefined}
              onKeyDown={
                bl.filePath ? (e) => triggerOnEnterSpace(e, () => onOpen?.(bl)) : undefined
              }
              title={bl.filePath ? 'Cliquer pour voir le PDF annoté' : undefined}
            >
              <div className="bl-import-icon">
                <FileText size={16} />
              </div>
              <div className="bl-import-info">
                <div className="bl-import-filename">{bl.filename || 'Import'}</div>
                <div className="bl-import-meta">
                  <span className="bl-import-type-badge">{docLabel}</span>
                  {sectionsCount > 0 && (
                    <span>
                      {sectionsCount} section{sectionsCount > 1 ? 's' : ''}
                    </span>
                  )}
                  {itemsCount > 0 && (
                    <span>
                      {itemsCount} article{itemsCount > 1 ? 's' : ''}
                    </span>
                  )}
                  {bl.createdAt && (
                    <span>
                      <Clock size={11} /> {formatDateSimple(bl.createdAt)}
                    </span>
                  )}
                </div>
              </div>
              <div className={`bl-import-status ${bl.status || 'pending'}`}>
                {bl.status === STATUS.VALIDATED
                  ? 'Validé'
                  : bl.status === STATUS.REJECTED
                    ? 'Rejeté'
                    : 'En attente'}
              </div>
              {editable && (
                <Tooltip content="Supprimer ce BL/BP" position="bottom">
                  <Button
                    variant="ghost"
                    className="bl-import-delete-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete?.(bl);
                    }}
                  >
                    <Trash2 size={14} />
                  </Button>
                </Tooltip>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
