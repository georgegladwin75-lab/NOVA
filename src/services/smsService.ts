import { Capacitor, registerPlugin } from '@capacitor/core'

interface NovaSmsPlugin {
  sendSms(options: { to: string; body: string }): Promise<void>
  openWhatsApp(options: { to: string; body: string }): Promise<void>
}

const sms = registerPlugin<NovaSmsPlugin>('NovaSms')

export async function sendSmsNative(to: string, body: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    // Fall back to the SMS intent URL on the web.
    window.open(`sms:${encodeURIComponent(to)}?body=${encodeURIComponent(body)}`, '_blank')
    return
  }
  await sms.sendSms({ to, body })
}

export async function openWhatsAppNative(to: string, body: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    const number = to.replace(/[^0-9]/g, '')
    window.open(`https://wa.me/${number}?text=${encodeURIComponent(body)}`, '_blank', 'noopener,noreferrer')
    return
  }
  await sms.openWhatsApp({ to, body })
}
