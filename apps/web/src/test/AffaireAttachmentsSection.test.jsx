import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import AffaireAttachmentsSection from '../components/affaires/AffaireAttachmentsSection';
import { openAttachmentInBrowserTab } from '../utils/openAttachmentInBrowser';

vi.mock('../utils/api', () => ({
  getApiUrl: () => 'http://localhost:3001/api',
}));

vi.mock('../utils/openAttachmentInBrowser', () => ({
  openAttachmentInBrowserTab: vi.fn(),
}));

describe('AffaireAttachmentsSection', () => {
  it('affiche l état vide', () => {
    const { container } = render(<AffaireAttachmentsSection />);

    expect(screen.getByText('Pièces et liens joints')).toBeInTheDocument();
    expect(screen.getByText('Aucune pièce jointe ou lien')).toBeInTheDocument();
    expect(container.querySelector('#affaire-section-pieces')).toHaveClass('is-empty');
  });

  it('affiche les fichiers locaux et ouvre le fichier dans un onglet', async () => {
    const user = userEvent.setup();
    render(
      <AffaireAttachmentsSection
        attachmentFiles={[{ name: 'bon.pdf', url: '/attachments/AF1/bon.pdf', size: '12 Ko' }]}
      />,
    );

    const link = screen.getByRole('link', { name: /bon.pdf/ });
    expect(link).toHaveAttribute('href', 'http://localhost:3001/attachments/AF1/bon.pdf');
    expect(screen.getByText('Fichiers (1)')).toBeInTheDocument();

    await user.click(link);
    expect(openAttachmentInBrowserTab).toHaveBeenCalledWith(
      'http://localhost:3001/attachments/AF1/bon.pdf',
    );
  });

  it('garde is-empty avec seulement un lien Drive', () => {
    const { container } = render(
      <AffaireAttachmentsSection
        linkedReservations={[
          { id: 1, vehicleName: 'Camion', googleDriveLink: 'https://drive.google.com/dossier' },
        ]}
      />,
    );

    expect(container.querySelector('#affaire-section-pieces')).toHaveClass('is-empty');
    expect(screen.getByText('Liens Drive (1)')).toBeInTheDocument();
  });

  it('affiche les liens Drive et les liens de description sans doublon', () => {
    const { container } = render(
      <AffaireAttachmentsSection
        linkedReservations={[
          {
            id: 1,
            vehicleName: 'Camion',
            googleDriveLinks: [
              { url: 'https://drive.google.com/dossier', label: 'Dossier chantier' },
            ],
          },
          { id: 2, googleDriveLink: 'https://drive.google.com/autre' },
        ]}
        descriptionLinks={[
          { url: 'https://drive.google.com/dossier', label: 'Doublon Drive' },
          { url: 'https://example.com', label: 'Site client', isDrive: false },
        ]}
      />,
    );

    expect(screen.getByText('Liens Drive (2)')).toBeInTheDocument();
    expect(screen.getByText('Dossier chantier')).toBeInTheDocument();
    expect(screen.getByText('via Camion')).toBeInTheDocument();
    expect(screen.getByText('Lien Drive')).toBeInTheDocument();
    expect(screen.getByText('Liens (description)')).toBeInTheDocument();
    expect(screen.getByText('Site client')).toBeInTheDocument();
    expect(screen.queryByText('Doublon Drive')).not.toBeInTheDocument();
    expect(container.querySelector('#affaire-section-pieces')).not.toHaveClass('is-empty');
  });

  it('gère la zone d upload au clic, au clavier et au glisser-déposer', async () => {
    const user = userEvent.setup();
    const onUploadClick = vi.fn();
    const onUploadFiles = vi.fn();
    const onDragStateChange = vi.fn();
    const { container } = render(
      <AffaireAttachmentsSection
        showUploadForm
        onUploadClick={onUploadClick}
        onUploadFiles={onUploadFiles}
        onDragStateChange={onDragStateChange}
      />,
    );
    const zone = container.querySelector('.upload-zone');

    await user.click(zone);
    expect(onUploadClick).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(zone, { key: 'Enter' });
    expect(onUploadClick).toHaveBeenCalledTimes(2);

    fireEvent.dragOver(zone);
    expect(onDragStateChange).toHaveBeenCalledWith(true);

    fireEvent.dragLeave(zone);
    expect(onDragStateChange).toHaveBeenCalledWith(false);

    const files = [new File(['contenu'], 'photo.jpg', { type: 'image/jpeg' })];
    fireEvent.drop(zone, { dataTransfer: { files } });
    expect(onDragStateChange).toHaveBeenLastCalledWith(false);
    expect(onUploadFiles).toHaveBeenCalledWith(files);

    const input = container.querySelector('input[type="file"]');
    fireEvent.change(input, { target: { files } });
    expect(onUploadFiles).toHaveBeenCalledTimes(2);
  });

  it('affiche la progression pendant un import', () => {
    render(<AffaireAttachmentsSection showUploadForm uploadProgress="upload" />);

    expect(screen.getByText('Import en cours...')).toBeInTheDocument();
    expect(
      screen.queryByText('Glissez des fichiers ici ou cliquez pour parcourir'),
    ).not.toBeInTheDocument();
  });
});
