import { useState } from 'react'

/**
 * Sentinel's repository repair engine needs a project workspace and trusted
 * server-side execution environment. An installed phone-only APK has neither.
 * Do not show repair controls that can only fail with a 501 response.
 */
export default function SentinelPanel() {
  const [open, setOpen] = useState(false)

  return (
    <section className="activity-panel sentinel-panel">
      <button type="button" className="activity-button" onClick={() => setOpen(value => !value)}>
        {open ? 'Hide SENTINEL' : 'NOVA SENTINEL'}
      </button>

      {open && (
        <div>
          <h3>SENTINEL — diagnostics status</h3>
          <p>
            Repository-level investigation and code repair are not enabled in the
            phone-only APK. The installed app does not contain NOVA’s source repository
            or a trusted build environment.
          </p>
          <h4>Unavailable on this device</h4>
          <ul>
            <li>Server error-history and repair-proposal APIs.</li>
            <li>AI-generated source patches and before/after repository review.</li>
            <li>Applying patches, running project tests, and rolling back source files.</li>
            <li>Verified repair-learning history.</li>
          </ul>
          <p>
            No repair will be attempted from this screen. This prevents NOVA from
            presenting a fake repair workflow or implying that app source code was changed.
          </p>
        </div>
      )}
    </section>
  )
}
