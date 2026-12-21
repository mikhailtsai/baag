import { defineConfig } from 'vite'

// Older checkouts may still have a generated public/baag.json.
// Only ship the editor's static assets, even when upgrading in place.
export default defineConfig({ publicDir: 'static' })
