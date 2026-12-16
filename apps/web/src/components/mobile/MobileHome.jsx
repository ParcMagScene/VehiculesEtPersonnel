import './MobileHome.css';

import {
  Briefcase,
  Camera,
  ClipboardList,
  FileText,
  Gamepad2,
  Map,
  Music,
  Package,
  ShoppingCart,
  Sparkles,
  Truck,
  Users,
  Video,
  Wrench,
} from 'lucide-react';

import { Button } from '@/design-system';

import { userHasPermission } from '../../utils/permissions';

function MobileHome({ onNavigate, currentUser, magtrisPublic = false, magtrisInviteCount = 0 }) {
  const canManageEquipment = userHasPermission(currentUser, 'canManageEquipmentMaintenance');
  const canManageCatalog = userHasPermission(currentUser, 'canManageCatalog');
  const isAdmin = !!currentUser?.isAdmin || currentUser?.role === 'admin';

  return (
    <div className="mobile-home">
      {/* Grille d'icônes modules */}
      <div className="home-grid">
        <Button
          type="button"
          className="home-grid-item parc"
          onClick={() => onNavigate('parc-dashboard')}
        >
          <Truck size={28} />
          <span>Véhicules</span>
        </Button>
        <Button
          type="button"
          className="home-grid-item affaires"
          onClick={() => onNavigate('affaires')}
        >
          <Briefcase size={28} />
          <span>Affaires</span>
        </Button>
        <Button type="button" className="home-grid-item tasks" onClick={() => onNavigate('tasks')}>
          <ClipboardList size={28} />
          <span>Tâches</span>
        </Button>
        <Button type="button" className="home-grid-item suivi" onClick={() => onNavigate('suivi')}>
          <FileText size={28} />
          <span>Suivi</span>
        </Button>
        <Button
          type="button"
          className="home-grid-item personnel"
          onClick={() => onNavigate('personnel')}
        >
          <Users size={28} />
          <span>Personnel</span>
        </Button>
        <Button
          type="button"
          className="home-grid-item equipment"
          onClick={() => onNavigate('equipment')}
        >
          <Package size={28} />
          <span>Équipements</span>
        </Button>
        {canManageEquipment && (
          <Button type="button" className="home-grid-item sav" onClick={() => onNavigate('sav')}>
            <Wrench size={28} />
            <span>SAV</span>
          </Button>
        )}
        {canManageCatalog && (
          <Button
            type="button"
            className="home-grid-item orders"
            onClick={() => onNavigate('orders')}
          >
            <ShoppingCart size={28} />
            <span>Commandes</span>
          </Button>
        )}
        <Button
          type="button"
          className="home-grid-item location"
          onClick={() => onNavigate('location')}
        >
          <Map size={28} />
          <span>Plan</span>
        </Button>
        <Button type="button" className="home-grid-item sonos" onClick={() => onNavigate('sonos')}>
          <Music size={28} />
          <span>Sonos</span>
        </Button>
        {isAdmin && (
          <Button
            type="button"
            className="home-grid-item video"
            onClick={() => onNavigate('video')}
          >
            <Video size={28} />
            <span>Caméras</span>
          </Button>
        )}
        {isAdmin && (
          <Button
            type="button"
            className="home-grid-item sneaky"
            onClick={() => onNavigate('sneaky')}
          >
            <Camera size={28} />
            <span>Photo furtive</span>
          </Button>
        )}
        {(isAdmin || magtrisPublic) && (
          <Button
            type="button"
            className="home-grid-item magtris"
            onClick={() => onNavigate('magtris')}
          >
            <Gamepad2 size={28} />
            {magtrisInviteCount > 0 && (
              <span className="home-grid-badge">
                {magtrisInviteCount > 9 ? '9+' : magtrisInviteCount}
              </span>
            )}
            <span>TetriMag</span>
          </Button>
        )}
        <a
          className="home-grid-item magtools"
          href="https://srv-locmat.local/magtools/"
          target="_blank"
          rel="noopener noreferrer"
        >
          <Sparkles size={28} />
          <span>Magtools</span>
        </a>
      </div>
    </div>
  );
}

export default MobileHome;
