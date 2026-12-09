import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Toolbar, ToolbarGroup } from '../components/ui/Toolbar';

describe('Toolbar', () => {
  it('rend une barre avec son libellé accessible', () => {
    render(
      <Toolbar label="Navigation du planning">
        <ToolbarGroup>Vues</ToolbarGroup>
      </Toolbar>,
    );

    const toolbar = screen.getByRole('toolbar', { name: 'Navigation du planning' });
    expect(toolbar).toHaveClass('ui-toolbar');
    expect(screen.getByText('Vues')).toHaveClass('ui-toolbar-group');
    expect(screen.getByText('Vues')).not.toHaveClass('ui-toolbar-group--start');
  });

  it('applique les variantes et l’alignement demandés', () => {
    const { container } = render(
      <Toolbar variant="three-zone">
        <ToolbarGroup align="center" grow wrap>
          Période
        </ToolbarGroup>
      </Toolbar>,
    );

    expect(container.firstChild).toHaveClass('ui-toolbar--three-zone');
    expect(screen.getByText('Période')).toHaveClass(
      'ui-toolbar-group--center',
      'ui-toolbar-group--grow',
      'ui-toolbar-group--wrap',
    );
  });
});
