export interface ImageCompressOptions {
  maxWidth?: number
  maxHeight?: number
  quality?: number
  mimeType?: 'image/jpeg' | 'image/webp'
}

export async function compressImage(
  file: File,
  options: ImageCompressOptions = {},
): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml' || file.type === 'image/gif') {
    return file
  }

  const maxWidth = options.maxWidth ?? 1600
  const maxHeight = options.maxHeight ?? 1600
  const quality = options.quality ?? 0.82
  const mimeType = options.mimeType ?? 'image/jpeg'

  const bitmap = await createImageBitmap(file)
  try {
    const ratio = Math.min(1, maxWidth / bitmap.width, maxHeight / bitmap.height)
    const targetWidth = Math.max(1, Math.round(bitmap.width * ratio))
    const targetHeight = Math.max(1, Math.round(bitmap.height * ratio))

    const canvas = document.createElement('canvas')
    canvas.width = targetWidth
    canvas.height = targetHeight

    const ctx = canvas.getContext('2d')
    if (!ctx) return file

    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight)

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, mimeType, quality)
    })

    if (!blob || blob.size >= file.size) {
      return file
    }

    const ext = mimeType === 'image/webp' ? '.webp' : '.jpg'
    const baseName = file.name.replace(/\.[^.]+$/, '')
    return new File([blob], `${baseName}${ext}`, {
      type: mimeType,
      lastModified: Date.now(),
    })
  } finally {
    bitmap.close()
  }
}
