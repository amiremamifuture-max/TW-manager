/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./web/src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        base: "#0f1726",
        surface: "#182235",
        surface2: "#202c42",
        gold: "#d7b46a",
        gold2: "#f0d99a",
        ink: "#eef3fb",
        muted: "#9aa8bf",
        paper: "#f6f4ef",
        paper2: "#ffffff",
        paperInk: "#182235"
      },
      boxShadow: {
        soft: "0 8px 24px rgba(0,0,0,0.18)"
      },
      borderRadius: {
        card: "1rem"
      }
    }
  },
  plugins: []
};
