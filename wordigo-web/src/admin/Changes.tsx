import { getChanges } from './adminApi';
import type { RecordedChange } from './adminApi';
import { useAdminData, when } from './admin';
import { AdminTable, Load } from './ui';

const loadLatest = () => getChanges(20);

/** A value from the record, short enough for a table cell. */
function brief(value: unknown): string {
  if (value === undefined || value === null) return '—';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

/** The latest changes made through the admin, newest first. */
export default function Changes() {
  const changes = useAdminData(loadLatest);

  return (
    <Load from={changes}>
      {rows => (
        <AdminTable<RecordedChange>
          rows={rows}
          rowKey={row => row.id}
          empty="no changes have been made through the admin yet"
          columns={[
            { label: 'when (UTC)', keep: true, cell: row => when(row.at) },
            { label: 'who', cell: row => row.admin },
            { label: 'what', cell: row => row.action },
            { label: 'to', cell: row => row.target, wide: true },
            { label: 'before', cell: row => brief(row.before) },
            { label: 'after', cell: row => brief(row.after) },
          ]}
        />
      )}
    </Load>
  );
}
