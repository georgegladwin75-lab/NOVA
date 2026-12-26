export type GeneratedImage = { bytes: Uint8Array; mimeType: 'image/jpeg' }

const NVIDIA_IMAGE_URL = 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein'

export async function generateNvidiaImage(options: {
  prompt: string
  apiKey: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}): Promise<GeneratedImage> {
  const prompt = options.prompt.trim()
  if (!prompt || prompt.length > 2000) throw new Error('Image prompt must be between 1 and 2,000 characters.')
  if (!options.apiKey.trim()) throw new Error('Add an NVIDIA API key in NOVA settings first.')
  const fetchImpl = options.fetchImpl ?? fetch
  let response: Response
  try {
    response = await fetchImpl(NVIDIA_IMAGE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt, width: 1024, height: 1024, steps: 16 }),
      signal: options.signal ?? AbortSignal.timeout(120000),
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new Error('Could not reach NVIDIA image generation. Check your connection and try again.')
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error('NVIDIA rejected the key or image-generation access. Check your NVIDIA account and API permissions.')
    if (response.status === 402) throw new Error('NVIDIA reports that image generation requires an available billing balance or entitlement.')
    if (response.status === 429) throw new Error('NVIDIA image generation is rate-limited. Wait and try again.')
    const detail = (await response.text().catch(() => '')).slice(0, 180)
    throw new Error(`NVIDIA image generation failed (HTTP ${response.status})${detail ? `: ${detail}` : '.'}`)
  }
  const payload = await response.json() as { artifacts?: { base64?: unknown }[] }
  const encoded = payload.artifacts?.[0]?.base64
  if (typeof encoded !== 'string' || encoded.length < 100 || encoded.length > 20_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error('NVIDIA returned an invalid or oversized image response.')
  }
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw new Error('NVIDIA response was not a valid JPEG image.')
  }
  return { bytes, mimeType: 'image/jpeg' }
}
