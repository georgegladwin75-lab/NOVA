import { useState } from 'react'

/**
 * The phone-only build has no remote master/device identity service.
 * Keep this panel honest: Android Keystore and local approval controls are
 * available, but remote pairing, revocation and server audit verification are not.
 */
export default function SecurityPanel() {
  const [open, setOpen] = useState(false)

  return (
    <section className="activity-panel security-panel">
      <button type="button" className="activity-button" onClick={() => setOpen(value => !value)}>
        {open ? 'Hide SECURITY' : 'NOVA SECURITY'}
      </button>

      {open && (
        <div>
          <h3>On-device security</h3>
          <p><strong>Mode:</strong> Phone-only, single-device operation.</p>
          <ul>
            <li>Provider credentials are stored in the Android Keystore-backed encrypted vault.</li>
            <li>Legacy provider keys are migrated before their old WebView storage values are deleted.</li>
            <li>Phone actions use NOVA’s approval flow and Android system handoff.</li>
            <li>App data backup is disabled in the Android manifest.</li>
          </ul>

          <h3>Not available in this build</h3>
          <ul>
            <li>Master-token sign-in and pairing additional devices.</li>
            <li>Remote device revocation and multi-device session management.</li>
            <li>Server-side tamper-evident audit verification.</li>
            <li>Sentinel source-code self-repair.</li>
          </ul>
          <p role="note">
            These controls require a separate trusted identity/audit service. NOVA does not
            pretend that this phone-only app can provide remote device security.
          </p>
        </div>
      )}
    </section>
  )
}
