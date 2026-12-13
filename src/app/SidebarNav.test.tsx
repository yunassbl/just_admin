import { vi } from 'vitest';
import { useLayoutEffect, useRef, useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { createTestRouter, TestRouter } from '../test/TestRouter';
import { UnsavedChangesPrompt } from '../shared/routing/useUnsavedChangesGuard';
import type { SessionUser } from '../api/contracts';
import { APP_NAME, branding } from '../config/app';
import { labels as l } from '../config/labels';
import { navigation } from '../config/navigation';
import { can } from '../config/permissions';
import { MenuBrand } from './MenuBrand';
import { SidebarNav, sidebarId } from './SidebarNav';

const user: SessionUser = {
  id: 1,
  email: 'super@example.com',
  name: '관리자 예시',
  role: 'super',
  status: 'active',
  mustChangePassword: false,
  lastLoginAt: null,
};

function Shell({
  mobile = true,
  blocked = false,
  role = user.role,
  initialCollapsed = true,
  onClose = () => undefined,
  onToggle = () => undefined,
}: {
  mobile?: boolean;
  blocked?: boolean;
  role?: SessionUser['role'];
  initialCollapsed?: boolean;
  onClose?: () => void;
  onToggle?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const app = useRef<HTMLDivElement>(null);
  return (
    <div ref={app}>
      <UnsavedChangesPrompt when={blocked} message="변경한 내용을 버릴까요?" />
      <MenuBrand
        label={mobile || collapsed ? l.menuOpen : l.menuClose}
        expanded={mobile ? open : !collapsed}
        opensDialog={mobile}
        controls={mobile ? undefined : sidebarId}
        onToggle={() => {
          if (mobile) setOpen(true);
          else {
            onToggle();
            setCollapsed((value) => !value);
          }
        }}
      />
      <button type="button">다른 작업</button>
      <SidebarNav
        user={{ ...user, role }}
        collapsed={collapsed}
        mobile={mobile}
        open={open}
        appRef={app}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
      />
    </div>
  );
}

afterEach(() => vi.restoreAllMocks());

function openMenu() {
  const trigger = screen.getByRole('button', { name: l.menuOpen });
  trigger.focus();
  fireEvent.click(trigger);
  return {
    trigger,
    dialog: screen.getByRole('dialog', { name: '어드민 메뉴' }),
  };
}

test('collapsed desktop links show decorative icons and retain accessible names and titles', () => {
  const toggle = vi.fn();
  render(
    <TestRouter initialEntries={['/items/7']}>
      <Shell mobile={false} onToggle={toggle} />
    </TestRouter>
  );
  expect(
    screen.getByRole('link', { name: APP_NAME }).getAttribute('title')
  ).toBe(APP_NAME);
  const menu = screen.getByRole('navigation', { name: '어드민 메뉴' });
  navigation.forEach((entry) => {
    const link = within(menu).getByRole('link', { name: entry.label });
    expect(link.getAttribute('title')).toBe(entry.label);
    expect(link.textContent).toBe('');
    expect(
      link.querySelector('svg[aria-hidden="true"] path')?.getAttribute('d')
    ).toBeTruthy();
  });
  expect(
    within(menu)
      .getByRole('link', { name: l.items })
      .classList.contains('is-active')
  ).toBe(true);
  const button = screen.getByRole('button', { name: l.menuOpen });
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText(branding.copyright)).toBeNull();
  expect(document.getElementById(button.getAttribute('aria-controls')!)).toBe(
    menu.closest('aside')
  );
  fireEvent.click(button);
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: l.menuClose })).toBe(button);
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText(branding.copyright)).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test.each<SessionUser['role']>(['super', 'admin', 'manager'])(
  '%s sees only permitted navigation links',
  (role) => {
    const current = { ...user, role };
    render(
      <TestRouter>
        <Shell mobile={false} role={role} initialCollapsed={false} />
      </TestRouter>
    );
    const menu = screen.getByRole('navigation', { name: '어드민 메뉴' });
    const visible = navigation.filter((entry) =>
      can(current, entry.permission)
    );
    const links = within(menu).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      visible.map((entry) => entry.path)
    );
    expect(
      links
        .filter((link) =>
          link.parentElement?.classList.contains('ja-nav-divider')
        )
        .map((link) => link.getAttribute('href'))
    ).toEqual(
      visible
        .filter(
          (entry, index) =>
            index > 0 && entry.group !== visible[index - 1].group
        )
        .map((entry) => entry.path)
    );
  }
);

test.each(['Escape', 'close control', 'backdrop'])(
  'mobile menu traps focus and %s restores focus and scrolling',
  (action) => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'scroll';
    try {
      render(
        <TestRouter>
          <Shell />
        </TestRouter>
      );
      expect(screen.queryByRole('navigation')).toBeNull();
      const { trigger, dialog } = openMenu();
      const close = within(dialog).getByRole('button', { name: l.menuClose });
      expect(document.activeElement).toBe(close);
      expect(within(dialog).getByText(branding.copyright)).toBeTruthy();
      expect(trigger.closest('[inert]')).not.toBeNull();
      expect(document.body.style.overflow).toBe('hidden');
      expect(screen.getAllByRole('navigation')).toHaveLength(1);
      const menu = within(dialog).getByRole('navigation');
      expect(
        within(menu).getByRole('link', { name: l.items }).textContent
      ).toContain(l.items);
      const links = within(menu).getAllByRole('link');
      links[links.length - 1].focus();
      fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Tab' });
      expect(document.activeElement).toBe(close);
      if (action === 'Escape') fireEvent.keyDown(dialog, { key: 'Escape' });
      else if (action === 'close control') fireEvent.click(close);
      else if (dialog.parentElement) fireEvent.mouseDown(dialog.parentElement);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByRole('navigation')).toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(trigger.closest('[inert]')).toBeNull();
      expect(document.body.style.overflow).toBe('scroll');
    } finally {
      document.body.style.overflow = previousOverflow;
    }
  }
);

test('a rejected Prompt keeps the drawer open and successful navigation closes it', () => {
  const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const router = createTestRouter(['/items']);
  render(
    <TestRouter router={router}>
      <Shell blocked />
    </TestRouter>
  );
  const { dialog, trigger } = openMenu();
  fireEvent.click(within(dialog).getByRole('link', { name: l.posts }));
  expect(confirmation).toHaveBeenCalledTimes(1);
  expect(router.state.location.pathname).toBe('/items');
  expect(screen.getByRole('dialog')).toBe(dialog);
  confirmation.mockReturnValue(true);
  fireEvent.click(within(dialog).getByRole('link', { name: l.posts }));
  expect(router.state.location.pathname).toBe('/posts');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

function Destination() {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => heading.current?.focus(), []);
  return (
    <h1 ref={heading} tabIndex={-1}>
      이동한 화면
    </h1>
  );
}

test('accepted mobile navigation releases its trap before the destination takes focus', () => {
  const router = createTestRouter(['/items']);
  render(
    <TestRouter router={router}>
      <Shell />
      <Routes>
        <Route path="/posts" element={<Destination />} />
        <Route path="*" element={null} />
      </Routes>
    </TestRouter>
  );
  const { dialog } = openMenu();
  fireEvent.click(within(dialog).getByRole('link', { name: l.posts }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole('heading', { name: '이동한 화면' })
  );
});

test('leaving the mobile breakpoint closes the drawer and preserves the desktop collapse preference', () => {
  const onClose = vi.fn();
  const { rerender } = render(
    <TestRouter>
      <Shell onClose={onClose} />
    </TestRouter>
  );
  openMenu();
  rerender(
    <TestRouter>
      <Shell mobile={false} onClose={onClose} />
    </TestRouter>
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole('navigation')).toHaveLength(1);
  const collapse = screen.getByRole('button', { name: l.menuOpen });
  expect(collapse.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(collapse);
  expect(document.body.style.overflow).not.toBe('hidden');
  screen.getByRole('button', { name: '다른 작업' }).focus();
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: '다른 작업' })
  );
  rerender(
    <TestRouter>
      <Shell onClose={onClose} />
    </TestRouter>
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('navigation')).toBeNull();
});

test('unmounting an open mobile menu releases its focus trap and body lock', () => {
  const { unmount } = render(
    <TestRouter>
      <Shell />
    </TestRouter>
  );
  openMenu();
  unmount();
  expect(document.body.style.overflow).not.toBe('hidden');
  const outside = document.createElement('button');
  document.body.appendChild(outside);
  outside.focus();
  expect(document.activeElement).toBe(outside);
  outside.remove();
});
