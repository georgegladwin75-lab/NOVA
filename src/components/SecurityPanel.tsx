import { useCallback, useEffect, useState } from 'react'
import { apiFetch, setApiToken } from '../services/api'

type Status = {
  you: { kind: 'master' | 'device'; name: string; id: string }
  devices: number
  selfRepairEnabled: boolean
  trustProxy: boolean
  protections: string[]
}
type Device = { id: string; name: string; platform?: string; created: string; lastSeen: string | null; revoked: boolean }
type AuditEntry = { id: string; ts: string; type: string; summary: string }

export default function SecurityPanel() {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Status | null>(null)
  const [devices, setDevices] = useState<Device[]>([])
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [deviceName, setDeviceName] = useState('My phone')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [windowsPairToken, setWindowsPairToken] = useState('')

  const refresh = useCallback(async () => {
    setBusy(true)
    try {
      const [s, d, a] = await Promise.all([
        apiFetch('/api/security/status'),
        apiFetch('/api/security/devices'),
        apiFetch('/api/security/audit?limit=15'),
      ])
      if (!s.ok || !d.ok || !a.ok) throw new Error('Could not load security information. Check your access token.')
      setStatus(await s.json())
      setDevices((await d.json()).devices)
      setAudit((await a.json()).entries)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not load security information.')
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (open) void refresh()
  }, [open, refresh])

  async function pair() {
    setBusy(true)
    try {
      const response = await apiFetch('/api/security/devices/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: deviceName, platform: 'android' }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Pairing failed.')
      setApiToken(data.token)
      setNotice('Done. This device now has its own private key. The master token is no longer saved on this device, so keep it safe in your .env file.')
      await refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Pairing failed.')
      setBusy(false)
    }
  }

  async function pairWindows() {
    setBusy(true)
    try {
      const response = await apiFetch('/api/security/devices/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'NOVA Windows Companion', platform: 'windows' }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Windows pairing failed.')
      setWindowsPairToken(data.token)
      setNotice('Windows Companion paired. Copy its one-time device token to the Windows app. The master token is never sent to the PC.')
      await refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Windows pairing failed.')
      setBusy(false)
    }
  }

  async function revoke(id: string) {
    setBusy(true)
    try {
      const response = await apiFetch(`/api/security/devices/${id}/revoke`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not remove the device.')
      if (status && id === status.you.id) {
        setApiToken('')
        setNotice('This device was removed. Enter a key in Settings to use NOVA again.')
        setStatus(null)
        setBusy(false)
        return
      }
      setNotice('Device removed. Its key no longer works.')
      await refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not remove the device.')
      setBusy(false)
    }
  }

  async function verify() {
    setBusy(true)
    try {
      const response = await apiFetch('/api/security/audit/verify')
      const data = await response.json()
      setNotice(
        data.ok
          ? `Action log is intact: ${data.count} entries checked, nothing was changed.`
          : `WARNING: the action log was changed. It breaks at entry ${data.brokenAt}: ${data.reason}.`
      )
    } catch {
      setNotice('Could not check the log.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="activity-panel security-panel">
      <button type="button" className="activity-button" onClick={() => setOpen(value => !value)}>
        {open ? 'Hide SECURITY' : 'NOVA SECURITY'}
      </button>

      {open && (
        <div>
          <h3>Who can use NOVA</h3>
          {status ? (
            <p>
              You are signed in as: <strong>{status.you.kind === 'master' ? 'master token' : `device "${status.you.name}"`}</strong>.
              {' '}Active devices: {status.devices}.
            </p>
          ) : (
            <p>Not signed in.</p>
          )}

          {status?.you.kind === 'master' && (
            <div>
              <p>Give this device its own private key, so the master token never sits in the app.</p>
              <input value={deviceName} onChange={event => setDeviceName(event.target.value)} aria-label="Device name" maxLength={40} />
              <button type="button" onClick={() => void pair()} disabled={busy}>Pair this device</button>
            </div>
          )}
          {status?.you.kind === 'master' && (
            <div>
              <button type="button" onClick={() => void pairWindows()} disabled={busy}>Pair Windows Companion</button>
            </div>
          )}
          {windowsPairToken && (
            <div>
              <p>One-time Windows device token. Copy it into NOVA Windows Companion:</p>
              <textarea value={windowsPairToken} readOnly rows={3} />
              <button type="button" onClick={() => setWindowsPairToken('')}>Hide token</button>
            </div>
          )}

          <ul>
            {devices.filter(device => !device.revoked).map(device => (
              <li key={device.id}>
                <strong>{device.name}</strong>
                {' '}({device.platform === 'windows' ? 'Windows' : device.platform === 'android' ? 'Android' : 'Other'})
                {' '}- added {new Date(device.created).toLocaleDateString()}
                {device.lastSeen ? `, last used ${new Date(device.lastSeen).toLocaleString()}` : ', not used yet'}
                {(status?.you.kind === 'master' || status?.you.id === device.id) && (
                  <button type="button" onClick={() => void revoke(device.id)} disabled={busy}>
                    {status?.you.id === device.id ? 'Remove this device' : 'Revoke'}
                  </button>
                )}
              </li>
            ))}
          </ul>

          <h3>Protection</h3>
          {status && (
            <ul>
              {status.protections.map(item => <li key={item}>{item}</li>)}
              <li>self-repair: {status.selfRepairEnabled ? 'ON (development only)' : 'off'}</li>
            </ul>
          )}

          <h3>Action log</h3>
          <button type="button" onClick={() => void verify()} disabled={busy}>Check the log has not been changed</button>
          <button type="button" onClick={() => void refresh()} disabled={busy}>{busy ? 'Working...' : 'Refresh'}</button>
          <ul>
            {audit.map(entry => (
              <li key={entry.id}>
                <small>{new Date(entry.ts).toLocaleString()}</small> <strong>{entry.type}</strong> {entry.summary}
              </li>
            ))}
            {audit.length === 0 && <li>No entries yet.</li>}
          </ul>

          {notice && <p role="status">{notice}</p>}
        </div>
      )}
    </section>
  )
}
