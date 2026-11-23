export interface MenuItem {
  label?: string;
  enabled?: boolean;
  click?: () => void;
  type?: 'separator';
}

export interface GatewayStatusLike {
  state?: string;
  error?: string | null;
  configurationError?: string | null;
  port?: number;
}

export interface TrayActions {
  open: () => void;
  startGateway: () => void;
  stopGateway: () => void;
  quit: () => void;
}

export function buildMenuTemplate(status: GatewayStatusLike, actions: TrayActions): MenuItem[];
export function trayTooltip(status: GatewayStatusLike): string;
