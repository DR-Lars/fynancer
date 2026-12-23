import tailwindcss from '@tailwindcss/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// DEV_HTTPS=true serves the dev server over HTTPS with a self-signed certificate
// (Enable Banking only accepts https:// redirect URLs). Set ORIGIN=https://localhost:5173 too.
const https = process.env.DEV_HTTPS === 'true';

export default defineConfig({
	plugins: [tailwindcss(), sveltekit(), ...(https ? [basicSsl()] : [])]
});
