import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

// Mock design-system
vi.mock('@/design-system', () => ({
  Button: ({ children, onClick, className, title, ...rest }) => (
    <button onClick={onClick} className={className} title={title} {...rest}>
      {children}
    </button>
  ),
  Input: ({ onChange, ...props }) => <input onChange={onChange} {...props} />,
  Select: ({ value, onChange, options = [], className = '', ...props }) => (
    <select value={value} onChange={onChange} className={className} {...props}>
      {options.map((opt) => (
        <option key={String(opt.value)} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  ),
  Modal: ({ open, children }) => (open ? <div data-testid="modal">{children}</div> : null),
  ModalHeader: ({ children }) => <div>{children}</div>,
  ModalBody: ({ children }) => <div>{children}</div>,
  ModalFooter: ({ children }) => <div>{children}</div>,
  Tooltip: ({ children }) => <>{children}</>,
}));

// Mock AffaireBadge
vi.mock('../components/AffaireBadge', () => ({
  default: ({ numero }) => <span data-testid="affaire-badge">{numero}</span>,
}));

// Mock lucide icons
vi.mock('lucide-react', () => ({
  Calendar: () => <span data-testid="icon-calendar" />,
  Check: () => <span data-testid="icon-check" />,
  Clock: () => <span data-testid="icon-clock" />,
  Edit2: () => <span data-testid="icon-edit" />,
  Trash2: () => <span data-testid="icon-trash" />,
  Eye: () => <span data-testid="icon-eye" />,
  EyeOff: () => <span data-testid="icon-eyeoff" />,
  Link: () => <span data-testid="icon-link" />,
  X: () => <span data-testid="icon-x" />,
  Truck: () => <span data-testid="icon-truck" />,
  MapPin: () => <span data-testid="icon-mappin" />,
  User: () => <span data-testid="icon-user" />,
}));

import { PlanningTaskRow } from '../components/planning/PlanningTaskRow';

const baseProps = {
  affaireByNum: new Map(),
  onNavigateToEntity: vi.fn(),
  onCycleStatus: vi.fn(),
  onDelete: vi.fn(),
  onToggleVisible: vi.fn(),
  onEdit: vi.fn(),
  onLinkTask: vi.fn(),
  onLinkTaskToGoogleEvent: vi.fn(),
  onAssignTaskPerson: vi.fn(),
  onPostponeTask: vi.fn(),
  googleEvents: [],
  persons: [],
  affaires: [],
  selectedDate: '2025-06-01',
  renderMultiAssign: vi.fn(() => null),
};

const makeTask = (overrides = {}) => ({
  id: 1,
  title: 'Tester la salle',
  status: 'pending',
  section: 'manual',
  visible: 1,
  sourceType: 'manual',
  googleEventTitle: '',
  affaireNum: '',
  notes: '',
  time: '',
  endTime: '',
  period: '',
  eventType: '',
  locationAddress: '',
  reservation_vehicle_name: '',
  reservation_vehicle_reg: '',
  personFirstName: '',
  personLastName: '',
  ...overrides,
});

describe('PlanningTaskRow', () => {
  it('affiche le titre de la tache', () => {
    render(<PlanningTaskRow {...baseProps} task={makeTask({ title: 'Ranger le depot' })} />);
    expect(screen.getByText('Ranger le Depot')).toBeInTheDocument();
  });

  it('normalise le titre affiché sans modifier le numéro d’affaire lié', () => {
    render(
      <PlanningTaskRow
        {...baseProps}
        task={makeTask({
          title: 'Liv afterworks opéra AF33891',
          affaireNum: 'AF33891',
        })}
      />,
    );

    expect(screen.getByText('Afterworks Opéra')).toBeInTheDocument();
    expect(screen.getByTestId('affaire-badge')).toHaveTextContent('AF33891');
  });

  it('affiche le badge Affaire quand affaireNum present', () => {
    render(<PlanningTaskRow {...baseProps} task={makeTask({ affaireNum: 'AF12345' })} />);
    expect(screen.getByTestId('affaire-badge')).toHaveTextContent('AF12345');
  });

  it('affiche le type de tâche dans sa propre colonne', () => {
    const { container } = render(
      <PlanningTaskRow
        {...baseProps}
        task={makeTask({ section: 'taches_prioritaires', title: 'Préparer les flight cases' })}
      />,
    );

    const typeColumn = container.querySelector('.ev-col-type');
    expect(typeColumn).toHaveTextContent('Tâches Prioritaires');
    expect(container.querySelector('.ev-col-nom')).not.toHaveTextContent('Tâches Prioritaires');
  });

  it('affiche l icone Check quand status done', () => {
    render(<PlanningTaskRow {...baseProps} task={makeTask({ status: 'done' })} />);
    expect(screen.getByTestId('icon-check')).toBeInTheDocument();
  });

  it('affiche l icone Clock quand status in_progress', () => {
    render(<PlanningTaskRow {...baseProps} task={makeTask({ status: 'in_progress' })} />);
    expect(screen.getByTestId('icon-clock')).toBeInTheDocument();
  });

  it('appelle onCycleStatus au clic sur le bouton status', async () => {
    const user = userEvent.setup();
    const task = makeTask();
    render(<PlanningTaskRow {...baseProps} task={task} />);
    const statusBtn = screen.getByTitle(/Statut:.*cliquer pour changer/);
    await user.click(statusBtn);
    expect(baseProps.onCycleStatus).toHaveBeenCalledWith(task);
  });

  it('appelle onEdit au clic sur le bouton modifier', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const task = makeTask();
    const { container } = render(<PlanningTaskRow {...baseProps} onEdit={onEdit} task={task} />);
    await user.click(container.querySelector('.task-row-clickable'));
    await user.click(screen.getByRole('button', { name: /Modifier/i }));
    expect(onEdit).toHaveBeenCalledWith(task);
  });

  it('appelle onDelete au clic sur le bouton supprimer', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const task = makeTask({ id: 42 });
    const { container } = render(
      <PlanningTaskRow {...baseProps} onDelete={onDelete} task={task} />,
    );
    await user.click(container.querySelector('.task-row-clickable'));
    await user.click(screen.getByRole('button', { name: /Supprimer/i }));
    expect(onDelete).toHaveBeenCalledWith(42);
  });

  it('appelle onToggleVisible au clic', async () => {
    const user = userEvent.setup();
    const onToggleVisible = vi.fn();
    const task = makeTask();
    const { container } = render(
      <PlanningTaskRow {...baseProps} onToggleVisible={onToggleVisible} task={task} />,
    );
    await user.click(container.querySelector('.task-row-clickable'));
    await user.click(screen.getByRole('button', { name: /Masquer/i }));
    expect(onToggleVisible).toHaveBeenCalledWith(task);
  });

  it('ajoute la classe task-done-row quand status done', () => {
    const { container } = render(
      <PlanningTaskRow {...baseProps} task={makeTask({ status: 'done' })} />,
    );
    expect(container.querySelector('.task-done-row')).toBeInTheDocument();
  });

  it('ajoute la classe google-task-row quand sourceType google_event', () => {
    const { container } = render(
      <PlanningTaskRow {...baseProps} task={makeTask({ sourceType: 'google_event' })} />,
    );
    expect(container.querySelector('.google-task-row')).toBeInTheDocument();
  });

  it('affiche le badge Google G quand google_event', () => {
    render(<PlanningTaskRow {...baseProps} task={makeTask({ sourceType: 'google_event' })} />);
    expect(screen.getByText('G')).toBeInTheDocument();
  });

  it('ajoute la classe hidden-display quand visible=0', () => {
    const { container } = render(
      <PlanningTaskRow {...baseProps} task={makeTask({ visible: 0 })} />,
    );
    expect(container.querySelector('.hidden-display')).toBeInTheDocument();
  });

  it('affiche la plaque verte et le nom bleu dans la colonne véhicule après le client', () => {
    render(
      <PlanningTaskRow
        {...baseProps}
        task={makeTask({
          section: 'chargement',
          affaireNum: 'AF12345',
          reservation_vehicle_name: 'Camion 1',
          reservation_vehicle_reg: 'AB-123-CD',
        })}
      />,
    );

    const plaque = screen.getByText('AB-123-CD');
    const vehicleName = screen.getByText('Camion 1');
    const affaireBadge = screen.getByTestId('affaire-badge');
    const row = plaque.closest('.task-row');
    expect(plaque).toBeInTheDocument();
    expect(plaque).toHaveClass('vehicle-registration-badge');
    expect(vehicleName).toHaveClass('vehicle-badge');
    expect(affaireBadge).toHaveTextContent('AF12345');
    expect(plaque.closest('.ev-col-vehicle')).toBeInTheDocument();
    expect(vehicleName.closest('.ev-col-vehicle')).toBe(plaque.closest('.ev-col-vehicle'));
    expect(
      row
        .querySelector('.ev-col-client')
        .compareDocumentPosition(plaque.closest('.ev-col-vehicle')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('affiche la plaque quand les champs véhicule sont en camelCase', () => {
    render(
      <PlanningTaskRow
        {...baseProps}
        task={makeTask({
          section: 'chargement',
          affaireNum: 'AF32718',
          reservationVehicleName: 'Atego',
          reservationVehicleReg: 'GG-043-YZ',
        })}
      />,
    );

    const plaque = screen.getByText('GG-043-YZ');
    const vehicleName = screen.getByText('Atego');
    expect(plaque).toHaveClass('vehicle-registration-badge');
    expect(vehicleName).toHaveClass('vehicle-badge');
    expect(plaque.closest('.ev-col-vehicle')).toBeInTheDocument();
    expect(vehicleName.closest('.ev-col-vehicle')).toBe(plaque.closest('.ev-col-vehicle'));
    expect(screen.getByTestId('affaire-badge')).toHaveTextContent('AF32718');
  });

  it('affiche les deux pastilles véhicule quelle que soit la section', () => {
    const { container } = render(
      <PlanningTaskRow
        {...baseProps}
        task={makeTask({
          section: 'manual',
          reservation_vehicle_name: 'Camion 1',
          reservation_vehicle_reg: 'AB-123-CD',
        })}
      />,
    );
    const vehicleCell = container.querySelector('.ev-col-vehicle');
    expect(vehicleCell.querySelector('.vehicle-registration-badge')).toHaveTextContent('AB-123-CD');
    expect(vehicleCell.querySelector('.vehicle-badge')).toHaveTextContent('Camion 1');
  });

  it('affiche le lien adresse quand locationAddress', () => {
    render(
      <PlanningTaskRow {...baseProps} task={makeTask({ locationAddress: '12 rue de la Paix' })} />,
    );
    const link = screen.getByText(/12 rue de la Paix/);
    expect(link.closest('a')).toHaveAttribute('href', expect.stringContaining('google.com/maps'));
  });

  it('affiche les notes inline', () => {
    render(<PlanningTaskRow {...baseProps} task={makeTask({ notes: 'Urgent' })} />);
    expect(screen.getByText('(Urgent)')).toBeInTheDocument();
  });

  it('affiche le temps avec horaire', () => {
    render(<PlanningTaskRow {...baseProps} task={makeTask({ time: '09:00', endTime: '11:00' })} />);
    expect(screen.getByText(/09:00/)).toBeInTheDocument();
    expect(screen.getByText(/11:00/)).toBeInTheDocument();
  });

  it('ouvre le modal au clic sur la ligne', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <PlanningTaskRow {...baseProps} task={makeTask({ affaireNum: '' })} />,
    );
    await user.click(container.querySelector('.task-row-clickable'));
    expect(screen.getByTestId('modal')).toBeInTheDocument();
    expect(screen.getByText(/Lier à une affaire/i)).toBeInTheDocument();
  });

  it("n'ouvre pas le modal Actions depuis la multi-affectation", async () => {
    const user = userEvent.setup();
    const renderMultiAssign = () => <button type="button">Affecter</button>;
    render(
      <PlanningTaskRow {...baseProps} renderMultiAssign={renderMultiAssign} task={makeTask()} />,
    );

    await user.click(screen.getByRole('button', { name: 'Affecter' }));

    expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
  });

  it('affiche la recherche affaire seulement dans le modal', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <PlanningTaskRow {...baseProps} task={makeTask({ affaireNum: 'AF12345' })} />,
    );
    expect(screen.queryByPlaceholderText(/Rechercher AF, client/i)).not.toBeInTheDocument();
    await user.click(container.querySelector('.task-row-clickable'));
    expect(screen.getByPlaceholderText(/Rechercher AF, client/i)).toBeInTheDocument();
  });

  it('reporter une tâche journée transmet la date et JOURNEE', async () => {
    const user = userEvent.setup();
    const onPostponeTask = vi.fn();
    const { container } = render(
      <PlanningTaskRow
        {...baseProps}
        onPostponeTask={onPostponeTask}
        task={makeTask({ id: 7, date: '2026-12-08', all_day: 1 })}
      />,
    );

    await user.click(container.querySelector('.task-row-clickable'));

    expect(container.querySelector('.task-actions-modal-select')).toHaveValue('JOURNEE');
    fireEvent.change(container.querySelector('input[type="date"]'), {
      target: { value: '2026-12-09' },
    });
    await user.click(screen.getByRole('button', { name: 'Appliquer' }));

    expect(onPostponeTask).toHaveBeenCalledWith(7, '2026-12-09', 'JOURNEE');
  });
});
