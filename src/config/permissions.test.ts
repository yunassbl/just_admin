import { can, PERMISSIONS } from './permissions';

test('matches every permission in the three role matrix', () => {
  const expected = {
    super: [...PERMISSIONS],
    admin: [
      'dashboard.view',
      'items.view',
      'items.create',
      'items.update',
      'items.bulkUpdate',
      'items.export',
      'categories.view',
      'categories.manage',
      'posts.view',
      'posts.manage',
      'admins.view',
      'auditLogs.view',
      'settings.view',
    ],
    manager: [
      'dashboard.view',
      'items.view',
      'categories.view',
      'posts.view',
      'settings.view',
    ],
  };
  (['super', 'admin', 'manager'] as const).forEach((role) => {
    expect(can({ role, status: 'active' }, null)).toBe(true);
    PERMISSIONS.forEach((permission) => {
      expect(can({ role, status: 'active' }, permission)).toBe(
        expected[role].some((value) => value === permission)
      );
    });
  });
});

test('denies missing users, unknown roles, inactive users and forced password sessions', () => {
  const denied = [
    null,
    undefined,
    {},
    { role: null, status: 'active' },
    { role: 'owner', status: 'active' },
    { role: 'toString', status: 'active' },
    { role: { toString: () => 'super' }, status: 'active' },
    { role: 'super', status: 'inactive' },
    { role: 'super', status: 'deleted' },
    { role: 'super' },
    { role: 'super', status: 'active', mustChangePassword: true },
  ];
  denied.forEach((user) => {
    expect(can(user, null)).toBe(false);
    PERMISSIONS.forEach((permission) =>
      expect(can(user, permission)).toBe(false)
    );
  });
});
