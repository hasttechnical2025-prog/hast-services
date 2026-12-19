'use client'

// Nén & thu nhỏ ảnh chụp từ camera điện thoại về <= 1280px (JPEG 0.82) trước khi gửi lên
// /api/ktv/doc-tem -> tránh chạm giới hạn 4.5MB Vercel serverless và đọc tem nhanh gấp nhiều lần.
export async function compressImageForUpload(file: File, maxDim = 1280, quality = 0.82): Promise<File> {
  if (typeof window === 'undefined' || !file.type.startsWith('image/')) return file
  // File đã rất nhỏ (< 400KB) và là JPEG/PNG -> giữ nguyên cho nhanh
  if (file.size <= 400 * 1024 && (file.type === 'image/jpeg' || file.type === 'image/png')) return file

  return new Promise<File>((resolve) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      try {
        let { width, height } = img
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height)
          width = Math.max(1, Math.round(width * ratio))
          height = Math.max(1, Math.round(height * ratio))
        }
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        if (!ctx) { resolve(file); return }
        ctx.drawImage(img, 0, 0, width, height)
        canvas.toBlob(
          (blob) => {
            if (!blob) { resolve(file); return }
            resolve(new File([blob], 'label.jpg', { type: 'image/jpeg' }))
          },
          'image/jpeg',
          quality,
        )
      } catch {
        resolve(file)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(file)
    }
    img.src = url
  })
}
