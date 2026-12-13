// Shared rules for images under public/images/ (used by add-image and check-images).
import path from 'node:path';

export const IMAGES_DIR = path.join(process.cwd(), 'public', 'images');

// Page textures are ~512px wide, so 1024px on the long edge is plenty.
export const MAX_EDGE = 1024;
export const MAX_BYTES = 300 * 1024;

// Non-WebP files that must stay as they are.
// profile.jpg is the favicon and OGP image; some SNS crawlers don't accept WebP there.
export const ALLOWED_NON_WEBP = new Set(['profile.jpg']);
