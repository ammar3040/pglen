import { Eye, PlugZap, ShieldCheck } from 'lucide-react';
import type { EnvId, SafeConnectionProfile } from '../../server/types';

interface Props {
  connections: SafeConnectionProfile[];
  activeEnv: EnvId;
  onSelectAndConfigure: (envId: EnvId) => void;
  onEnterSamplePreview: () => void;
}

export function ConnectOnboarding({
  connections,
  activeEnv,
  onSelectAndConfigure,
  onEnterSamplePreview,
}: Props) {
  const activeConn = connections.find((c) => c.id === activeEnv);
  const envName = activeConn?.label ?? activeEnv;

  return (
    <main className="main">
      <div className="onboarding">
        <div className="onboarding-hero">
          <span className="brace">
            {`{ ${envName} `}
            <i>{'}_'}</i>
          </span>
          <h1>Connect your database</h1>
          <p>
            No PostgreSQL connection is configured for <strong>{envName}</strong> yet.
            Add your host/IP or connection URL to inspect real tables and live row/cell diffs.
            Your credentials and cache stay on this computer only.
          </p>

          <div className="onboarding-actions">
            <button
              type="button"
              className="btn primary"
              onClick={() => onSelectAndConfigure(activeEnv)}
            >
              <PlugZap size={15} />
              <span>Connect {envName}</span>
            </button>
            <button
              type="button"
              className="btn"
              onClick={onEnterSamplePreview}
            >
              <Eye size={15} />
              <span>Preview sample layout</span>
            </button>
          </div>
        </div>

        <div className="onboarding-grid">
          {connections.map((conn) => {
            const tier = conn.tier === 'live' ? 'live' : conn.tier === 'staging' ? 'staging' : 'local';
            return (
              <div
                key={conn.id}
                className={`env-card ${conn.id === activeEnv ? 'active' : ''}`}
              >
                <div className="top">
                  <i className={`dot ${tier}${conn.configured ? '' : ' unconfigured'}`} />
                  <span>{conn.label}</span>
                  <span className={`tag ${conn.configured ? '' : 'warn'}`}>
                    {conn.configured ? 'configured' : 'not set'}
                  </span>
                </div>
                <p className="muted mono" style={{ fontSize: 11.5, marginTop: 10, wordBreak: 'break-all' }}>
                  {conn.configured ? conn.maskedUrl : 'No host or URL added yet'}
                </p>
                <button
                  type="button"
                  className="btn sm"
                  style={{ marginTop: 12 }}
                  onClick={() => onSelectAndConfigure(conn.id)}
                >
                  <PlugZap size={13} />
                  <span>{conn.configured ? 'Manage' : 'Configure'}</span>
                </button>
              </div>
            );
          })}
        </div>

        <p className="onboarding-note">
          <ShieldCheck size={14} />
          <span>
            Once connected, PgLens always displays live data from your PostgreSQL database — sample data is never shown for connected environments.
          </span>
        </p>
      </div>
    </main>
  );
}
