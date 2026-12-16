import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { PublicApiClient } from '../api/client';
import type { SessionUser } from '../api/contracts';
import { labels as l } from '../config/labels';
import type { ResetControls } from '../shared/appControls';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import '../shared/preferences/preferences.css';
import { AppRoutes } from './AppRoutes';
import { NavigationNoticeProvider } from '../shared/routing/NavigationNotice';
import { MenuBrand } from './MenuBrand';
import { SidebarNav, sidebarId } from './SidebarNav';
import { SIDEBAR_MOBILE_QUERY, useMediaQuery } from './useMediaQuery';

export function AdminLayout({
  api,
  user,
  reset,
  resetBusy,
}: ResetControls & {
  api: PublicApiClient;
  user: SessionUser;
}) {
  const { preferences } = usePreferences();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('just-admin:sidebar') === 'collapsed';
    } catch {
      return false;
    }
  });
  const app = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const mobile = useMediaQuery(SIDEBAR_MOBILE_QUERY);
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeMenu = useCallback(() => setMobileOpen(false), []);
  const demoBadge = reset && (
    <span className="ja-badge ja-badge-latin">DEMO</span>
  );
  const accountIdentity = (
    <span className="ja-account-identity">
      {user.name} · {l.roles[user.role]}
    </span>
  );
  const logout = (
    <button
      type="button"
      onClick={() => {
        // A rejected leave confirmation must keep both the draft and session.
        void navigate('/login', { replace: true, state: { signOut: true } });
      }}
    >
      {l.logout}
    </button>
  );
  return (
    <div
      ref={app}
      className={`ja-app ${collapsed ? 'ja-collapsed' : ''}`}
      data-table-density={
        preferences.tableDensity === 'compact' ? 'compact' : undefined
      }
    >
      <a
        className="ja-skip-link"
        href="#ja-main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('ja-main-content')?.focus();
        }}
      >
        본문으로 바로가기
      </a>
      <header className="ja-topbar">
        <MenuBrand
          label={mobile || collapsed ? l.menuOpen : l.menuClose}
          expanded={mobile ? mobileOpen : !collapsed}
          controls={mobile ? undefined : sidebarId}
          opensDialog={mobile}
          onToggle={(event) => {
            if (mobile) {
              // Pointer activation does not focus buttons in every browser.
              event.currentTarget.focus();
              setMobileOpen(true);
              return;
            }
            const next = !collapsed;
            setCollapsed(next);
            try {
              localStorage.setItem(
                'just-admin:sidebar',
                next ? 'collapsed' : 'expanded'
              );
            } catch {
              /* Optional preference. */
            }
          }}
        />
        {mobile ? (
          demoBadge
        ) : (
          <div className="ja-topbar-actions">
            {demoBadge}
            {accountIdentity}
            {logout}
          </div>
        )}
      </header>
      <SidebarNav
        user={user}
        collapsed={collapsed}
        mobile={mobile}
        open={mobileOpen}
        onClose={closeMenu}
        appRef={app}
        mobileAccount={
          <section className="ja-mobile-account" aria-label={l.account}>
            <strong>{user.name}</strong>
            <small>{l.roles[user.role]}</small>
            {logout}
          </section>
        }
      />
      <div className="ja-main">
        <main
          id="ja-main-content"
          tabIndex={-1}
          className="ja-content"
          aria-busy={resetBusy || undefined}
          inert={resetBusy}
        >
          <NavigationNoticeProvider
            scope={`${user.id}:${user.role}:${user.status}:${resetBusy}`}
          >
            <AppRoutes
              api={api}
              user={user}
              reset={reset}
              resetBusy={resetBusy}
            />
          </NavigationNoticeProvider>
        </main>
      </div>
    </div>
  );
}
