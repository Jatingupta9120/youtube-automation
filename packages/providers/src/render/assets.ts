import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Repo-root `assets/` (same depth from src/render and dist/render). */
export const ASSETS_DIR = resolve(__dirname, '../../../../assets');
export const FONTS_DIR = resolve(ASSETS_DIR, 'fonts');
export const YUNET_MODEL_PATH = resolve(ASSETS_DIR, 'models', 'face_detection_yunet_2023mar.onnx');

/** Font family names as libass/fontconfig sees them (files live in FONTS_DIR). */
export const FONTS = {
  heavy: 'Montserrat Black',
  bold: 'Montserrat ExtraBold',
  regular: 'Montserrat SemiBold',
  devanagari: 'Noto Sans Devanagari',
} as const;
