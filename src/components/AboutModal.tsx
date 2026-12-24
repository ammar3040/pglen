import { useEffect, useState } from 'react';
import { ExternalLink, Gift, Lock, RefreshCw, ShieldCheck, Sparkles, X } from 'lucide-react';
import pgLensLogo from '../assets/pglens-pg-icon.svg';

interface Props {
  onClose: () => void;
}

const GITHUB_URL = 'https://github.com/ammar3040/pglen';

function osLabel(platform?: string): string {
  if (platform === 'darwin') return 'macOS';
  if (platform === 'linux') return 'Linux';
  if (platform === 'win32') return 'Windows';
  return 'Web';
}

export function AboutModal({ onClose }: Props) {
  const bridge = typeof window !== 'undefined' ? window.pglensWindow : undefined;
  const [version, setVersion] = useState<string>('');

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    void bridge
      .getVersion()
      .then((v) => {
        if (alive && v) setVersion(v);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [bridge]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="overlay" onClick={onClose}>
      <div
        className="dialog-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="aboutHeading"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="d-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <img src={pgLensLogo} alt="PgLens logo" width={40} height={44} style={{ flexShrink: 0 }} />
            <div>
              <span className="brace">
                {'{ About PgLens '}
                <i>{'}_'}</i>
              </span>
              <h2 id="aboutHeading" style={{ marginTop: 4 }}>
                PgLens {version ? `v${version}` : ''}
              </h2>
              <p style={{ marginTop: 2 }}>
                Every table. Every change. In focus. · {osLabel(bridge?.platform)}
              </p>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close about dialog">
            <X size={16} />
          </button>
        </div>

        <div className="d-body">
          <div className="env-card active">
            <div className="top" style={{ flexWrap: 'wrap' }}>
              <Gift size={16} style={{ color: 'var(--added)' }} />
              <span>100% Free right now</span>
              <span className="tag" style={{ borderColor: 'color-mix(in oklab, var(--added) 45%, transparent)', color: 'var(--added)' }}>
                Free
              </span>
            </div>
            <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.6, marginTop: 8 }}>
              PgLens is completely free to use on <strong>Windows, macOS, and Linux</strong> — no paid plan,
              no account required, and no subscription gate. Download once, connect your PostgreSQL databases,
              and inspect live row and cell changes instantly.
            </p>
          </div>

          <div className="env-card">
            <div className="top">
              <Sparkles size={15} style={{ color: 'var(--primary-text)' }} />
              <span>What PgLens does</span>
            </div>
            <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.65, marginTop: 8 }}>
              Built for developers and DBAs who need to see <strong>exactly what changed</strong> in PostgreSQL
              without digging through logs. Switch between <strong>Local, Staging, and Live</strong> environments,
              color-code writes (<strong>Added</strong>, <strong>Manual SQL</strong>, <strong>MySQL Sync</strong>,{' '}
              <strong>API</strong>, and <strong>Deleted</strong>), inspect exact old → new cell values, stream the
              cross-table Timeline, and copy clean JSON or SQL snippets in one click.
            </p>
          </div>

          <div className="env-card">
            <div className="top">
              <ShieldCheck size={16} style={{ color: 'var(--primary-text)' }} />
              <span>How secure PgLens is</span>
            </div>
            <ul className="about-list">
              <li>
                <Lock size={13} />
                <span>
                  <strong>Read-only browsing by default:</strong> table reads run inside{' '}
                  <code>BEGIN READ ONLY</code> transactions with strict statement timeouts.
                </span>
              </li>
              <li>
                <Lock size={13} />
                <span>
                  <strong>Local-only credentials &amp; cache:</strong> your database URLs, passwords, pins, and memory
                  cache stay strictly on this computer. <strong>0 bytes</strong> of your database are stored on PgLens servers.
                </span>
              </li>
              <li>
                <Lock size={13} />
                <span>
                  <strong>Zero extra tables in your app schemas:</strong> optional change triggers write solely to an
                  isolated <code>jd_inspector</code> schema inside your own database and uninstall cleanly anytime.
                </span>
              </li>
              <li>
                <Lock size={13} />
                <span>
                  <strong>Automatic secret redaction:</strong> columns like <code>password_hash</code>,{' '}
                  <code>token_hash</code>, <code>secret_hash</code>, and <code>totp_secret</code> are masked as{' '}
                  <code>***REDACTED***</code> before diffs are stored.
                </span>
              </li>
              <li>
                <Lock size={13} />
                <span>
                  <strong>Sandboxed desktop shell:</strong> <code>contextIsolation: true</code>,{' '}
                  <code>nodeIntegration: false</code>, <code>sandbox: true</code>, and origin-checked IPC.
                </span>
              </li>
            </ul>
          </div>
        </div>

        <div className="d-foot" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <a
            className="btn ghost"
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink size={14} />
            <span>GitHub Repository</span>
          </a>
          <div style={{ display: 'flex', gap: 8 }}>
            {bridge?.isDesktop && (
              <button
                type="button"
                className="btn"
                onClick={() => bridge.checkForUpdates()}
              >
                <RefreshCw size={13} />
                <span>Check for updates</span>
              </button>
            )}
            <button type="button" className="btn primary" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
