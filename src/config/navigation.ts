import type { Permission } from './permissions';
import { routes } from './routes';
import type {
  RouteDefinition,
  RouteMenu,
  ScreenRouteDefinition,
} from './routes';

export interface NavigationItem {
  path: string;
  label: string;
  permission: Permission | null;
  group: string;
  icon?: string;
}
const definitions: readonly RouteDefinition[] = routes;
export const navigation: NavigationItem[] = definitions
  .filter(
    (
      route
    ): route is ScreenRouteDefinition & {
      menu: RouteMenu;
    } => route.kind === 'screen' && !!route.menu
  )
  .sort((left, right) => left.menu.order - right.menu.order)
  .map((route) => ({
    path: route.path,
    label: route.title,
    permission: route.permission,
    group: route.menu.group,
    icon: route.menu.icon,
  }));
