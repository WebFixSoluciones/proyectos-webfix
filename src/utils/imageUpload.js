import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { storage, getAppId } from '../firebase';

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'bmp', 'avif', 'jfif']);

export function isImageFile(file) {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase().trim();
  if (type.startsWith('image/')) return true;
  const name = String(file.name || '').toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() : '';
  return IMAGE_EXTENSIONS.has(ext);
}

/**
 * Comprime una imagen en el navegador a tamaño liviano (< 60 KB típicamente)
 * preservando fondo blanco para PNG transparentes.
 */
export function compressCatalogImage(file, maxWidth = 520, maxHeight = 520, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const rawDataUrl = String(e.target?.result || '');
      if (!rawDataUrl) {
        reject(new Error('No se pudo leer el archivo de imagen.'));
        return;
      }

      // SVGs livianos pasan directo sin rasterizar
      const isSvg = String(file.type || '').toLowerCase().includes('svg') || String(file.name || '').toLowerCase().endsWith('.svg');
      if (isSvg) {
        resolve({ blob: file, dataUrl: rawDataUrl, contentType: 'image/svg+xml' });
        return;
      }

      const img = new window.Image();
      img.onload = () => {
        try {
          let width = img.naturalWidth || img.width || maxWidth;
          let height = img.naturalHeight || img.height || maxHeight;

          if (width > maxWidth || height > maxHeight) {
            const ratio = Math.min(maxWidth / width, maxHeight / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve({ blob: file, dataUrl: rawDataUrl, contentType: file.type || 'image/jpeg' });
            return;
          }

          // Fondo blanco limpio para evitar fondos negros en PNG/WebP transparentes
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          canvas.toBlob(
            (blob) => {
              resolve({
                blob: blob || file,
                dataUrl,
                contentType: 'image/jpeg'
              });
            },
            'image/jpeg',
            quality
          );
        } catch {
          resolve({ blob: file, dataUrl: rawDataUrl, contentType: file.type || 'image/jpeg' });
        }
      };
      img.onerror = () => reject(new Error('No se pudo decodificar la imagen. Prueba con JPG, PNG o WebP.'));
      img.src = rawDataUrl;
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('TIMEOUT_STORAGE')), ms);
    })
  ]);
}

/**
 * Procesa y carga la imagen de un producto o servicio:
 * 1) Comprime en cliente y entrega vista previa inmediata (`onPreview`).
 * 2) Intenta subir a Firebase Storage con timeout corto (5s).
 * 3) Si Storage falla (CORS, permisos o timeout), conserva el dataUrl comprimido (~25-45 KB) sin error.
 */
export async function uploadCatalogImage(file, { folder = 'products', onPreview } = {}) {
  if (!isImageFile(file)) {
    throw new Error('Selecciona una imagen válida (JPG, PNG, WebP, GIF o SVG).');
  }
  if (file.size && file.size > 12 * 1024 * 1024) {
    throw new Error('La imagen supera los 12 MB. Selecciona un archivo más liviano.');
  }

  const { blob, dataUrl, contentType } = await compressCatalogImage(file, 520, 520, 0.8);
  onPreview?.(dataUrl);

  if (storage && blob) {
    try {
      const tenantId = getAppId();
      const cleanName = String(file.name || 'image.jpg').replace(/[^a-zA-Z0-9.-]/g, '_');
      const path = `artifacts/${tenantId}/inventory/${folder}/${Date.now()}_${cleanName}`;
      const sRef = storageRef(storage, path);
      await withTimeout(uploadBytes(sRef, blob, { contentType }), 5000);
      const downloadUrl = await withTimeout(getDownloadURL(sRef), 4000);
      if (downloadUrl) {
        return { url: downloadUrl, source: 'storage' };
      }
    } catch (storageErr) {
      console.warn('Firebase Storage no disponible para imagen de catálogo, usando imagen optimizada local:', storageErr?.message || storageErr);
    }
  }

  return { url: dataUrl, source: 'embedded' };
}
