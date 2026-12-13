import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { NavLink, useLocation } from 'react-router';
import type { SessionUser } from '../api/contracts';
import { branding } from '../config/app';
import { labels as l } from '../config/labels';
import { navigation } from '../config/navigation';
import { can } from '../config/permissions';
import { Modal } from '../shared/ui/Modal';
import { MenuBrand } from './MenuBrand';
import { MenuIcon } from './MenuIcon';

const menuLabel = '어드민 메뉴';
const copyright = branding.copyright.trim();
export const sidebarId = 'ja-sidebar';

export function SidebarNav({
  user,
  collapsed,
  mobile,
  open,
  onClose,
  appRef,
  mobileAccount,
}: {
  user: SessionUser;
  collapsed: boolean;
  mobile: boolean;
  open: boolean;
  onClose: () => void;
  appRef: RefObject<HTMLElement | null>;
  mobileAccount?: ReactNode;
}) {
  const location = useLocation();
  const previousLocation = useRef(location);
  const navigated = previousLocation.current !== location;
  const scrollRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    previousLocation.current = location;
    if (open && (!mobile || navigated)) onClose();
  }, [location, navigated, mobile, open, onClose]);

  const compact = !mobile && collapsed;
  const visible = !mobile || (open && !navigated);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const nav = navRef.current;
    if (!visible || !scroll || !nav) return;

    const viewport = scroll.parentElement;
    const updateShadow = () => {
      viewport?.toggleAttribute(
        'data-more-below',
        scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop > 1
      );
    };
    const revealActiveLink = () => {
      const active = nav.querySelector('[aria-current="page"]');
      if (active && scroll.clientHeight > 0) {
        const bounds = scroll.getBoundingClientRect();
        const link = active.getBoundingClientRect();
        const shift =
          link.top < bounds.top
            ? link.top - bounds.top
            : Math.max(0, link.bottom - bounds.bottom);
        if (shift) scroll.scrollTop += shift;
      }
      updateShadow();
    };

    revealActiveLink();
    scroll.addEventListener('scroll', updateShadow, { passive: true });
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(revealActiveLink);
    observer?.observe(scroll);
    observer?.observe(nav);
    return () => {
      scroll.removeEventListener('scroll', updateShadow);
      observer?.disconnect();
    };
  }, [compact, mobile, visible, location.pathname]);

  const menu = (
    <div className="ja-menu-viewport">
      <div
        ref={scrollRef}
        className={
          mobile ? 'ja-menu-scroll ja-mobile-sidebar' : 'ja-menu-scroll'
        }
      >
        {mobile && mobileAccount}
        <nav ref={navRef} aria-label={menuLabel}>
          {navigation
            .filter((entry) => can(user, entry.permission))
            .map((entry, index, entries) => {
              const startsGroup = entry.group !== entries[index - 1]?.group;
              return (
                <div
                  key={entry.path}
                  className={
                    index > 0 && startsGroup ? 'ja-nav-divider' : undefined
                  }
                >
                  {startsGroup && entry.group && !compact && (
                    <p className="ja-nav-group">{entry.group}</p>
                  )}
                  <NavLink
                    to={entry.path}
                    className={({ isActive }) =>
                      isActive ? 'is-active' : undefined
                    }
                    aria-label={entry.label}
                    title={entry.label}
                  >
                    <MenuIcon name={entry.icon} />
                    {!compact && entry.label}
                  </NavLink>
                </div>
              );
            })}
        </nav>
        {!compact && copyright && (
          <small className="ja-sidebar-footer">{copyright}</small>
        )}
      </div>
    </div>
  );

  if (mobile)
    return visible ? (
      <Modal
        title={menuLabel}
        onClose={onClose}
        drawer={{ background: appRef }}
      >
        <MenuBrand label={l.menuClose} onToggle={onClose} />
        {menu}
      </Modal>
    ) : null;

  return (
    <aside id={sidebarId} className="ja-sidebar">
      {menu}
    </aside>
  );
}
