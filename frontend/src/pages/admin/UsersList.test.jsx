// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { screen, within, cleanup } from '@testing-library/react';
import UsersList from './UsersList';
import { usersAdminAPI } from '../../api/endpoints';
import fr from '../../locales/fr.json';
import { renderWithAuth, useFrench } from '../../test/testUtils';

vi.mock('../../api/endpoints', () => ({
  usersAdminAPI: { getAll: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));

const users = [
  { _id: 'admin-1', name: 'Alice Admin', email: 'alice@example.com', role: 'admin', isActive: true },
  { _id: 'user-2', name: 'Bob Client', email: 'bob@example.com', role: 'user', isActive: true },
];

// Same shape as GET /api/users/me: the id is exposed as `id`, not `_id`.
const me = { id: 'admin-1', name: 'Alice Admin', email: 'alice@example.com', role: 'admin', isAdmin: false };

const rowOf = (name) => screen.getByText(name).closest('tr');

beforeAll(useFrench);
beforeEach(() => {
  vi.clearAllMocks();
  usersAdminAPI.getAll.mockResolvedValue({
    data: { success: true, data: users, pagination: { page: 1, limit: 10, total: 2, pages: 1 } },
  });
});
afterEach(cleanup);

describe('UsersList', () => {
  it('hides role change and deactivation on the current user row', async () => {
    renderWithAuth(<UsersList />, { auth: { isAuthenticated: true, user: me } });

    await screen.findByText('Alice Admin');
    const own = within(rowOf('Alice Admin'));
    expect(own.queryByRole('button', { name: fr.admin.actions.edit })).toBeNull();
    expect(own.queryByRole('button', { name: fr.admin.actions.delete })).toBeNull();
    expect(own.getByText(fr.admin.users.ownAccount)).toBeTruthy();
  });

  it('keeps the actions on other users rows', async () => {
    renderWithAuth(<UsersList />, { auth: { isAuthenticated: true, user: me } });

    await screen.findByText('Bob Client');
    const other = within(rowOf('Bob Client'));
    expect(other.getByRole('button', { name: fr.admin.actions.edit })).toBeTruthy();
    expect(other.getByRole('button', { name: fr.admin.actions.delete })).toBeTruthy();
    expect(other.queryByText(fr.admin.users.ownAccount)).toBeNull();
  });
});
