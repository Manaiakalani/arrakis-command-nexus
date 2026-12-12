'use client';

import { createContext, useContext } from 'react';

export const Role = createContext('pending');
export function useAccess() {
  const role = useContext(Role);
  return { role, edit: ['editor', 'legacy', 'operator', 'admin'].includes(role), operate: ['legacy', 'operator', 'admin'].includes(role) };
}

export function RoleMatrix() {
  return <div className="mt-4 overflow-x-auto">
    <table className="w-full text-left text-sm">
      <caption className="sr-only">Role permissions</caption>
      <thead><tr>{['Permission', 'Viewer', 'Editor', 'Operator'].map(label => <th className="p-2" key={label}>{label}</th>)}</tr></thead>
      <tbody>{['Read dashboard', 'Edit configuration and moderate', 'Manage services, backups and access'].map((label, i) =>
        <tr key={label} className="border-t border-th-border-m"><th scope="row" className="p-2 font-medium">{label}</th>
          {[0, 1, 2].map(level => <td key={level} className="p-2">{level >= i ? 'Yes' : 'No'}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}
