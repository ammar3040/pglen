import type { ColorTab } from '../../server/types';

interface Props {
  activeTab: ColorTab;
  onChangeTab: (tab: ColorTab) => void;
  counts: {
    all: number;
    newRows: number;
    manualUpdates: number;
    mysqlSync: number;
    appWrites: number;
    deleted: number;
  };
}

export function ColorTabs({ activeTab, onChangeTab, counts }: Props) {
  const tabs: Array<{
    id: ColorTab;
    label: string;
    glyph?: string;
    color?: string;
    count?: number;
    hint: string;
  }> = [
    { id: 'all', label: 'All', count: counts.all, hint: 'All rows with diff margin & cell highlights' },
    { id: 'new_row', label: 'New', glyph: '+', color: 'var(--diff-added-bar)', count: counts.newRows, hint: 'Whole rows recently inserted' },
    { id: 'manual_edit', label: 'Manual', glyph: '✎', color: 'var(--diff-manual-bar)', count: counts.manualUpdates, hint: 'Exact cells edited manually (pgAdmin / psql / SQL)' },
    { id: 'mysql_sync', label: 'MySQL Sync', glyph: '⇄', color: 'var(--diff-sync-bar)', count: counts.mysqlSync, hint: 'Rows or cells synced one-way from MySQL' },
    { id: 'app_write', label: 'App API', glyph: '◆', color: 'var(--diff-api-bar)', count: counts.appWrites, hint: 'Cells updated by backend API / workers' },
    { id: 'deleted', label: 'Deleted', glyph: '−', color: 'var(--diff-deleted-bar)', count: counts.deleted, hint: 'Recently deleted rows captured before removal' },
    { id: 'timeline', label: 'Live Feed', glyph: '≡', color: 'var(--accent)', hint: 'Chronological stream across all tables' },
  ];

  return (
    <div className="color-tabs-bar">
      <div className="color-tabs" role="tablist" aria-label="Change filters">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            className={`color-tab tab-${t.id} ${activeTab === t.id ? 'active' : ''}`}
            onClick={() => onChangeTab(t.id)}
            title={t.hint}
          >
            {t.glyph && (
              <span className="tab-glyph" style={{ color: t.color }}>
                {t.glyph}
              </span>
            )}
            <span>{t.label}</span>
            {t.count !== undefined && <span className="tab-count mono">{t.count}</span>}
          </button>
        ))}
      </div>

      <div className="legend-inline">
        <span className="legend-item">
          <span className="legend-bar" style={{ background: 'var(--diff-added-bar)' }} />
          Added
        </span>
        <span className="legend-item">
          <span className="legend-bar" style={{ background: 'var(--diff-manual-bar)' }} />
          Manual
        </span>
        <span className="legend-item">
          <span className="legend-bar" style={{ background: 'var(--diff-sync-bar)' }} />
          MySQL Sync
        </span>
        <span className="legend-item">
          <span className="legend-bar" style={{ background: 'var(--diff-api-bar)' }} />
          App API
        </span>
      </div>
    </div>
  );
}
