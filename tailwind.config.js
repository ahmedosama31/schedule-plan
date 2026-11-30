/** @type {import('tailwindcss').Config} */
export default {
  // Class names are only generated for files listed here. Add new source folders to this list.
  content: [
    './index.html',
    './*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './pages/**/*.{ts,tsx}',
    './lib/**/*.{ts,tsx}',
  ],
  darkMode: 'class',
};
