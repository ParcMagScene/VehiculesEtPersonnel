import {
  Download,
  ExternalLink,
  File,
  FileText,
  FolderOpen,
  LinkIcon,
  Paperclip,
  Upload,
} from 'lucide-react';

import { Input, SectionHeader, Spinner } from '@/design-system';

import { getApiUrl } from '../../utils/api';
import { openAttachmentInBrowserTab } from '../../utils/openAttachmentInBrowser';
import { triggerOnEnterSpace } from './affaireDetailUtils';

const ATTACHMENTS_BASE_URL = getApiUrl().replace('/api', '');

export default function AffaireAttachmentsSection({
  attachmentFiles = [],
  descriptionLinks = [],
  linkedReservations = [],
  showUploadForm = false,
  uploadDragging = false,
  uploadProgress = null,
  fileInputRef,
  onDragStateChange,
  onUploadClick,
  onUploadFiles,
}) {
  const driveLinks = linkedReservations.flatMap((reservation) => {
    const fromResa = reservation.vehicleName || reservation.id;
    if (reservation.googleDriveLinks?.length) {
      return reservation.googleDriveLinks.map((link) => ({ ...link, fromResa }));
    }
    if (reservation.googleDriveLink?.trim()) {
      return [{ url: reservation.googleDriveLink, label: 'Lien Drive', fromResa }];
    }
    return [];
  });

  const driveUrls = new Set(driveLinks.map((link) => link.url));
  const descLinks = descriptionLinks.filter((link) => !driveUrls.has(link.url));
  const isEmpty = attachmentFiles.length === 0 && descriptionLinks.length === 0;
  const hasContent = attachmentFiles.length + driveLinks.length + descLinks.length > 0;

  return (
    <section id="affaire-section-pieces" className={`detail-section${isEmpty ? ' is-empty' : ''}`}>
      <SectionHeader
        className="detail-section-title"
        icon={<Paperclip size={15} />}
        title="Pièces et liens joints"
      />
      {showUploadForm && (
        <div
          className={`upload-zone ${uploadDragging ? 'dragging' : ''} ${uploadProgress ? 'uploading' : ''}`}
          role="button"
          tabIndex={0}
          onDragOver={(event) => {
            event.preventDefault();
            onDragStateChange?.(true);
          }}
          onDragLeave={() => onDragStateChange?.(false)}
          onDrop={(event) => {
            event.preventDefault();
            onDragStateChange?.(false);
            onUploadFiles?.(event.dataTransfer.files);
          }}
          onClick={onUploadClick}
          onKeyDown={(event) => triggerOnEnterSpace(event, () => onUploadClick?.())}
        >
          <Input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(event) => onUploadFiles?.(event.target.files)}
          />
          {uploadProgress ? (
            <>
              <Spinner size="sm" /> Import en cours...
            </>
          ) : (
            <>
              <Upload size={20} />
              <span>Glissez des fichiers ici ou cliquez pour parcourir</span>
            </>
          )}
        </div>
      )}
      {!hasContent ? (
        <p className="detail-empty">Aucune pièce jointe ou lien</p>
      ) : (
        <div className="detail-list">
          {attachmentFiles.length > 0 && (
            <>
              <div className="detail-list-subheader">
                <FolderOpen size={12} /> Fichiers ({attachmentFiles.length})
              </div>
              {attachmentFiles.map((file, index) => (
                <a
                  key={`file-${index}`}
                  href={`${ATTACHMENTS_BASE_URL}${file.url}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="detail-list-item link-item file-item"
                  title="Ouvrir dans un onglet du navigateur"
                  onClick={(event) => {
                    event.preventDefault();
                    openAttachmentInBrowserTab(`${ATTACHMENTS_BASE_URL}${file.url}`);
                  }}
                >
                  <File size={13} />
                  <span className="link-name">{file.name}</span>
                  {file.size && <span className="link-source">{file.size}</span>}
                  <Download size={12} className="link-external-icon" />
                </a>
              ))}
            </>
          )}
          {driveLinks.length > 0 && (
            <>
              <div className="detail-list-subheader">
                <LinkIcon size={12} /> Liens Drive ({driveLinks.length})
              </div>
              {driveLinks.map((link, index) => (
                <a
                  key={`drive-${index}`}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="detail-list-item link-item"
                >
                  <LinkIcon size={13} />
                  <span className="link-name">{link.label || link.url}</span>
                  {link.fromResa && <span className="link-source">via {link.fromResa}</span>}
                  <ExternalLink size={12} className="link-external-icon" />
                </a>
              ))}
            </>
          )}
          {descLinks.length > 0 && (
            <>
              <div className="detail-list-subheader">
                <FileText size={12} /> Liens (description)
              </div>
              {descLinks.map((link, index) => (
                <a
                  key={`desc-${index}`}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`detail-list-item link-item${link.isDrive ? ' drive-link' : ''}`}
                >
                  <LinkIcon size={13} />
                  <span className="link-name">{link.label}</span>
                  <ExternalLink size={12} className="link-external-icon" />
                </a>
              ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}
